"""Run with: python -m unittest discover -s tests -p test_runner.py -v."""

import contextlib
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

RUNNER_PATH = Path(__file__).resolve().parents[1] / "public" / "downloads" / "yuandian-runner.py"
SPEC = importlib.util.spec_from_file_location("yuandian_runner", RUNNER_PATH)
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)


def metadata(**changes):
    result = {"code": "int main() {}", "standard": "c++17", "mode": "tokens",
              "timeLimit": 1, "inputSize": 0, "expectedSize": 0}
    result.update(changes)
    return result


def payload(meta=None, input_data=b"", expected=b""):
    if meta is None:
        meta = metadata(inputSize=len(input_data), expectedSize=len(expected))
    encoded = json.dumps(meta).encode("utf-8")
    return struct.pack(">I", len(encoded)) + encoded + input_data + expected


def batch_metadata(cases=None, **changes):
    result = {key: value for key, value in metadata().items() if key not in ("inputSize", "expectedSize")}
    result["cases"] = cases if cases is not None else [{"name": "case 1", "inputSize": 0, "expectedSize": 0}]
    result.update(changes)
    return result


def batch_payload(cases, **changes):
    meta = batch_metadata([{"name": name, "inputSize": len(data), "expectedSize": len(expected)}
                           for name, data, expected in cases], **changes)
    encoded = json.dumps(meta).encode("utf-8")
    return struct.pack(">I", len(encoded)) + encoded + b"".join(data + expected for _, data, expected in cases)


class BoundedReader(io.BytesIO):
    def read(self, size=-1):
        if not 0 <= size <= runner.CHUNK_SIZE:
            raise AssertionError("Comparison attempted an unbounded read")
        return super().read(size)


class ComparisonTests(unittest.TestCase):
    def compare(self, expected, actual, mode="tokens"):
        return runner.compare_streams(BoundedReader(expected), BoundedReader(actual), mode)

    def test_ascii_tokens_ignore_only_ascii_whitespace(self):
        self.assertIsNone(self.compare(b" \t1\r\n2\v3\f", b"1 2 3"))
        self.assertIsNotNone(self.compare("a\u00a0b".encode(), b"a b"))
        self.assertIsNone(self.compare(b"", b" \t\n"))

    def test_exact_bytes_and_one_based_index(self):
        self.assertEqual(self.compare(b"abc", b"ab", "exact"),
                         {"index": 3, "expected": "c", "actual": ""})
        self.assertEqual(self.compare(b"a\n", b"a\r\n", "exact")["index"], 2)
        self.assertIsNone(self.compare(b"\x00\xff", b"\x00\xff", "exact"))

    def test_token_index_and_missing_token(self):
        self.assertEqual(self.compare(b"a b c", b"a b d")["index"], 3)
        self.assertEqual(self.compare(b"a b", b"a"),
                         {"index": 2, "expected": "b", "actual": ""})
        self.assertEqual(self.compare(b"", b"extra")["actual"], "extra")

    def test_large_tokens_stream_across_different_boundaries(self):
        huge = b"a" * (runner.CHUNK_SIZE * 4 + 37)
        self.assertIsNone(self.compare(b" " + huge + b" z", huge + b"\t z"))
        difference = self.compare(huge + b"x", huge + b"y")
        self.assertEqual(difference["index"], 1)
        self.assertLessEqual(len(difference["expected"]), 160)
        self.assertLessEqual(len(difference["actual"]), 160)
        exact = self.compare(huge + b"x", huge + b"y", "exact")
        self.assertEqual(exact["index"], len(huge) + 1)

    def test_comparison_cancellation(self):
        event = threading.Event()
        event.set()
        for mode in ("tokens", "exact"):
            with self.assertRaises(runner.Cancelled):
                runner.compare_streams(io.BytesIO(b"a"), io.BytesIO(b"a"), mode, event)


class ValidationTests(unittest.TestCase):
    def test_valid_limits_and_standards(self):
        for standard in ("c++11", "c++14", "c++17", "c++20", "c++23"):
            self.assertEqual(runner.validate_metadata(metadata(standard=standard))["standard"], standard)
        runner.validate_metadata(metadata(timeLimit=60, inputSize=runner.MAX_FILE, expectedSize=runner.MAX_FILE))

    def test_invalid_metadata(self):
        invalid = [None, [], {}, metadata(code=4), metadata(code="\ud800"),
                   metadata(standard="gnu++17"), metadata(mode="unknown"),
                   metadata(timeLimit=True), metadata(timeLimit=0), metadata(timeLimit=61), metadata(timeLimit=10 ** 1000),
                   metadata(timeLimit=float("nan")), metadata(timeLimit=float("inf")),
                   metadata(timeLimit="1"), metadata(inputSize=-1), metadata(inputSize=True),
                   metadata(inputSize=1.5), metadata(expectedSize=runner.MAX_FILE + 1),
                   metadata(code="x" * (runner.MAX_SOURCE + 1))]
        for value in invalid:
            with self.subTest(value=str(value)[:80]), self.assertRaises(runner.APIError):
                runner.validate_metadata(value)


class BatchValidationTests(unittest.TestCase):
    def test_valid_boundaries(self):
        case = {"name": "x" * 200, "inputSize": runner.MAX_FILE, "expectedSize": runner.MAX_FILE}
        runner.validate_batch_metadata(batch_metadata([case, case]))
        runner.validate_batch_metadata(batch_metadata([{"name": "", "inputSize": 0, "expectedSize": 0}] * 100))

    def test_case_fields_counts_and_total(self):
        invalid = [None, [], {}, batch_metadata([]), batch_metadata([{}] * 101),
                   batch_metadata(cases="bad"), batch_metadata([None]),
                   batch_metadata([{"name": 5, "inputSize": 0, "expectedSize": 0}]),
                   batch_metadata([{"name": "x" * 201, "inputSize": 0, "expectedSize": 0}]),
                   batch_metadata([{"name": "\ud800", "inputSize": 0, "expectedSize": 0}]),
                   batch_metadata([{"name": "a", "inputSize": True, "expectedSize": 0}]),
                   batch_metadata([{"name": "a", "inputSize": -1, "expectedSize": 0}]),
                   batch_metadata([{"name": "a", "inputSize": 0, "expectedSize": runner.MAX_FILE + 1}]),
                   batch_metadata([{"name": "a", "inputSize": runner.MAX_FILE, "expectedSize": runner.MAX_FILE}] * 3),
                   batch_metadata(code=4), batch_metadata(timeLimit=float("nan"))]
        for value in invalid:
            with self.subTest(value=repr(value)[:100]), self.assertRaises(runner.APIError):
                runner.validate_batch_metadata(value)


class BatchExecutionTests(unittest.TestCase):
    def run_batch(self, script, cases, mode="tokens", setup=None):
        instance = runner.Runner()
        self.assertTrue(instance.begin())
        instance.begin_batch(len(cases))
        actual_monitor = instance.monitor
        counts = {"compile": 0, "run": 0}

        def monitor(command, directory, stdin, output, errors, limit):
            if "-O2" in command:
                counts["compile"] += 1
                Path(output).write_bytes(b"")
                Path(errors).write_bytes(b"")
                return None, 0, 0
            counts["run"] += 1
            return actual_monitor([sys.executable, "-c", script], directory, stdin, output, errors, limit)

        try:
            with tempfile.TemporaryDirectory() as directory, mock.patch.object(instance, "monitor", monitor):
                for index, (_, data, expected) in enumerate(cases, 1):
                    Path(directory, "input-%d.bin" % index).write_bytes(data)
                    Path(directory, "expected-%d.bin" % index).write_bytes(expected)
                meta = batch_metadata([{"name": name, "inputSize": len(data), "expectedSize": len(expected)}
                                       for name, data, expected in cases], mode=mode)
                if setup:
                    setup(instance)
                result = instance.execute_batch(meta, directory)
                return result, counts
        finally:
            instance.finish()

    def test_compile_once_mixed_results_and_continue_after_re(self):
        script = "import sys; n=int(sys.stdin.read()); sys.exit(7) if n<0 else print(n*2)"
        result, counts = self.run_batch(script, [("first", b"2", b"4"), ("wrong", b"3", b"7"),
                                                  ("crash", b"-1", b""), ("last", b"4", b"8")])
        self.assertEqual(counts, {"compile": 1, "run": 4})
        self.assertEqual([item["verdict"] for item in result["results"]], ["AC", "WA", "RE", "AC"])
        self.assertEqual([item["index"] for item in result["results"]], [1, 2, 3, 4])
        self.assertEqual(result["completed"], 4)
        self.assertEqual(result["passed"], 2)
        self.assertFalse(result["cancelled"])
        self.assertIsNone(result["compileResult"])

    def test_tle_then_ac_and_ole_then_ac(self):
        result, _ = self.run_batch("import sys,time; n=int(sys.stdin.read()); time.sleep(5) if n else print('ok')",
                                   [("slow", b"1", b""), ("fast", b"0", b"ok")])
        self.assertEqual([item["verdict"] for item in result["results"]], ["TLE", "AC"])
        with mock.patch.object(runner, "MAX_STDOUT", 8192):
            result, _ = self.run_batch("import sys,os; n=int(sys.stdin.read()); os.write(1,b'x'*65536) if n else print('ok')",
                                       [("large", b"1", b""), ("small", b"0", b"ok")])
        self.assertEqual([item["verdict"] for item in result["results"]], ["OLE", "AC"])

    def test_each_case_has_empty_distinct_working_directory(self):
        script = ("from pathlib import Path; p=Path('marker'); print('dirty' if p.exists() else 'clean'); "
                  "p.write_text('created')")
        result, counts = self.run_batch(script, [("a", b"", b"clean"), ("b", b"", b"clean")])
        self.assertEqual([item["verdict"] for item in result["results"]], ["AC", "AC"])
        self.assertEqual(counts["compile"], 1)

    def test_ce_and_compile_cancel_have_zero_cases(self):
        for reason, code, verdict in ((None, 1, "CE"), ("CANCELLED", 1, "CANCELLED")):
            instance = runner.Runner()
            instance.begin()
            instance.begin_batch(2)
            try:
                def failed(command, directory, stdin, output, errors, limit):
                    Path(errors).write_bytes(b"compiler failure")
                    return reason, code, 1
                with tempfile.TemporaryDirectory() as directory, mock.patch.object(instance, "monitor", failed) as monitor:
                    result = instance.execute_batch(batch_metadata([{}] * 2), directory)
                self.assertEqual(result["results"], [])
                self.assertEqual(result["completed"], 0)
                self.assertEqual(result["compileResult"]["verdict"], verdict)
                self.assertEqual(result["cancelled"], verdict == "CANCELLED")
            finally:
                instance.finish()

    def test_cancel_second_keeps_first_never_starts_third_and_snapshots(self):
        entered = threading.Event()
        instance = runner.Runner()
        instance.begin()
        instance.begin_batch(3)
        response = []
        calls = []
        def execute_case(meta, directory, executable, input_path, expected_path):
            calls.append(str(directory))
            if len(calls) == 1:
                return instance.result("AC")
            entered.set()
            instance.cancel.wait(5)
            return instance.result("CANCELLED")
        try:
            with tempfile.TemporaryDirectory() as directory, \
                    mock.patch.object(instance, "compile", return_value=(Path(directory) / "program", None)), \
                    mock.patch.object(instance, "execute_case", execute_case):
                meta = batch_metadata([{"name": name} for name in ("one", "two", "three")])
                worker = threading.Thread(target=lambda: response.append(instance.execute_batch(meta, directory)))
                worker.start()
                try:
                    self.assertTrue(entered.wait(5))
                    snapshot = instance.status()
                    self.assertEqual(snapshot["batch"]["completed"], 1)
                    self.assertEqual(snapshot["batch"]["currentIndex"], 2)
                    snapshot["batch"]["results"][0]["verdict"] = "corrupted"
                    self.assertEqual(instance.status()["batch"]["results"][0]["verdict"], "AC")
                finally:
                    instance.request_cancel()
                    worker.join(5)
                self.assertFalse(worker.is_alive())
                self.assertEqual(len(calls), 2)
                self.assertEqual([item["verdict"] for item in response[0]["results"]], ["AC", "CANCELLED"])
                self.assertEqual(response[0]["completed"], 2)
                self.assertEqual(response[0]["passed"], 1)
                self.assertTrue(response[0]["cancelled"])
        finally:
            instance.finish()

    def test_real_process_second_case_cancel_retains_first_and_skips_third(self):
        workers = []
        def setup(instance):
            def stop_second():
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    state = instance.status()
                    if state.get("batch", {}).get("currentIndex") == 2 and state["phase"] == "running":
                        instance.request_cancel()
                        return
                    threading.Event().wait(0.005)
            worker = threading.Thread(target=stop_second)
            worker.start()
            workers.append(worker)
        result, counts = self.run_batch("import sys,time; n=int(sys.stdin.read()); time.sleep(20) if n else print('ok')",
                                       [("first", b"0", b"ok"), ("second", b"1", b""), ("third", b"0", b"ok")], setup=setup)
        for worker in workers:
            worker.join(5)
            self.assertFalse(worker.is_alive())
        self.assertEqual([item["verdict"] for item in result["results"]], ["AC", "CANCELLED"])
        self.assertEqual(result["completed"], 2)
        self.assertEqual(result["passed"], 1)
        self.assertTrue(result["cancelled"])
        self.assertLessEqual(counts["run"], 2)

    def test_finished_case_files_removed_before_next_case(self):
        instance = runner.Runner()
        instance.begin()
        instance.begin_batch(2)
        observed = []
        try:
            with tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                for index in (1, 2):
                    (root / ("input-%d.bin" % index)).write_bytes(b"data")
                    (root / ("expected-%d.bin" % index)).write_bytes(b"answer")
                def execute_case(meta, working, executable, input_path, expected_path):
                    working = Path(working)
                    self.assertEqual(list(working.iterdir()), [])
                    if observed:
                        self.assertFalse(observed[0].exists())
                        self.assertFalse((root / "input-1.bin").exists())
                        self.assertFalse((root / "expected-1.bin").exists())
                    observed.append(working)
                    (working / "stdout.bin").write_bytes(b"output")
                    return instance.result("AC")
                with mock.patch.object(instance, "compile", return_value=(root / "program", None)), \
                        mock.patch.object(instance, "execute_case", execute_case):
                    result = instance.execute_batch(batch_metadata([{"name": "a"}, {"name": "b"}]), directory)
                self.assertEqual(result["passed"], 2)
                self.assertTrue(all(not path.exists() for path in observed))
                self.assertFalse((root / "input-2.bin").exists())
                self.assertFalse((root / "expected-2.bin").exists())
        finally:
            instance.finish()

    def test_cancel_during_compare(self):
        def setup(instance):
            original = runner.compare_streams
            def cancel_compare(expected, actual, mode, cancel):
                instance.request_cancel()
                return original(expected, actual, mode, cancel)
            self.compare_patch = mock.patch.object(runner, "compare_streams", cancel_compare)
            self.compare_patch.start()
            self.addCleanup(self.compare_patch.stop)
        result, counts = self.run_batch("print('ok')", [("a", b"", b"ok"), ("b", b"", b"ok")], setup=setup)
        self.assertEqual([item["verdict"] for item in result["results"]], ["CANCELLED"])
        self.assertEqual(counts["run"], 1)
        self.assertTrue(result["cancelled"])


class ExecutionTests(unittest.TestCase):
    """Use Python programs to exercise real subprocesses without depending on G++."""
    def run_script(self, script, expected=b"", mode="tokens", timeout=1, cancel_after=None):
        instance = runner.Runner()
        self.assertTrue(instance.begin())
        actual_monitor = instance.monitor
        compiled = []

        def monitor(command, directory, stdin, output, errors, limit):
            if not compiled:
                compiled.append(True)
                Path(output).write_bytes(b"")
                Path(errors).write_bytes(b"")
                return None, 0, 0
            return actual_monitor([sys.executable, "-c", script], directory, stdin, output, errors, limit)

        timer = None
        try:
            with tempfile.TemporaryDirectory() as directory, mock.patch.object(instance, "monitor", monitor):
                Path(directory, "input.bin").write_bytes(b"")
                Path(directory, "expected.bin").write_bytes(expected)
                if cancel_after is not None:
                    timer = threading.Timer(cancel_after, instance.request_cancel)
                    timer.start()
                result = instance.execute(metadata(mode=mode, timeLimit=timeout), directory)
                self.assertEqual(instance.phase, "comparing" if result["verdict"] in ("AC", "WA") else "running")
                return result
        finally:
            if timer:
                timer.cancel()
                timer.join()
            instance.finish()
            self.assertEqual(instance.status(), {"version": 1, "capabilities": ["batch-v1"], "busy": False, "phase": "idle"})

    def test_ac_wa_re_and_elapsed(self):
        result = self.run_script("print('1 2')", b"1\n2")
        self.assertEqual(result["verdict"], "AC")
        self.assertIsInstance(result["elapsedMs"], (int, float))
        self.assertGreater(result["elapsedMs"], 0)
        self.assertEqual(result["outputBytes"], 5 if os.name == "nt" else 4)
        self.assertEqual(self.run_script("print('wrong')", b"right")["verdict"], "WA")
        result = self.run_script("import sys; sys.stderr.write('failure'); sys.exit(7)")
        self.assertEqual(result["verdict"], "RE")
        self.assertIn("failure", result["diagnostics"])
        self.assertIn("7", result["message"])

    def test_tle(self):
        result = self.run_script("import time; time.sleep(10)")
        self.assertEqual(result["verdict"], "TLE")
        self.assertGreaterEqual(result["elapsedMs"], 1000)
        self.assertLess(result["elapsedMs"], 4000)

    def test_stdout_and_stderr_ole(self):
        for descriptor, limit in ((1, "MAX_STDOUT"), (2, "MAX_STDERR")):
            with self.subTest(descriptor=descriptor), mock.patch.object(runner, limit, 8192):
                result = self.run_script("import os; os.write(%d, b'x' * 65536)" % descriptor)
                self.assertEqual(result["verdict"], "OLE")
                self.assertLessEqual(len(result["diagnostics"].encode("utf-8")), runner.MAX_DIAGNOSTICS)

    def test_cancel_running_process(self):
        started = time.monotonic()
        result = self.run_script("import time; time.sleep(20)", cancel_after=0.2)
        self.assertEqual(result["verdict"], "CANCELLED")
        self.assertLess(time.monotonic() - started, 5)

    def test_compile_failure_and_cancel(self):
        instance = runner.Runner()
        for reason, returncode, verdict in ((None, 1, "CE"), ("TLE", -1, "CE"), ("CANCELLED", -1, "CANCELLED")):
            with self.subTest(verdict=verdict), tempfile.TemporaryDirectory() as directory:
                def failed(command, cwd, stdin, output, errors, limit):
                    self.assertEqual(limit, 30)
                    self.assertEqual(command[1:4], ["-std=c++17", "-O2", "main.cpp"])
                    Path(errors).write_bytes(b"compiler diagnostic")
                    return reason, returncode, 1
                with mock.patch.object(instance, "monitor", failed):
                    result = instance.execute(metadata(), directory)
                self.assertEqual(result["verdict"], verdict)
                self.assertIsNone(result["elapsedMs"])
                self.assertEqual(result["diagnostics"], "compiler diagnostic")

    def test_missing_compiler_has_actionable_error(self):
        instance = runner.Runner("yuandian-no-such-compiler-executable")
        with tempfile.TemporaryDirectory() as directory:
            result = instance.execute(metadata(), directory)
        self.assertEqual(result["verdict"], "ERROR")
        self.assertIn("Compiler not found", result["message"])
        self.assertIn("--compiler", result["message"])

    @unittest.skipUnless(os.name == "nt", "Windows Job Object handle regression")
    def test_cancel_releases_all_inherited_file_handles_immediately(self):
        for iteration in range(12):
            with self.subTest(iteration=iteration), tempfile.TemporaryDirectory() as directory:
                input_path = Path(directory) / "input.bin"
                input_path.write_bytes(b"fixture")
                output, errors = Path(directory) / "out", Path(directory) / "err"
                instance = runner.Runner()
                child = "import time; time.sleep(30)"
                parent = ("import subprocess,sys,time; "
                          "subprocess.Popen([sys.executable,'-c',%r]); "
                          "print('ready',flush=True); time.sleep(30)") % child
                result = []
                with open(input_path, "rb") as input_stream:
                    worker = threading.Thread(target=lambda: result.append(instance.monitor(
                        [sys.executable, "-c", parent], directory, input_stream, output, errors, 10)))
                    worker.start()
                    try:
                        deadline = time.monotonic() + 5
                        while (not output.exists() or output.stat().st_size == 0) and time.monotonic() < deadline:
                            worker.join(0.01)
                        self.assertTrue(output.exists() and output.stat().st_size > 0)
                    finally:
                        instance.cancel.set()
                        worker.join(5)
                    self.assertFalse(worker.is_alive())
                    self.assertEqual(result[0][0], "CANCELLED")
                # No grace period: deletion must work as soon as monitor returns.
                input_path.unlink()
                output.unlink()
                errors.unlink()

    def test_cancel_kills_child_process(self):
        instance = runner.Runner()
        with tempfile.TemporaryDirectory() as directory:
            marker = str(Path(directory) / "escaped.txt")
            child = "import time,pathlib; time.sleep(1); pathlib.Path(%r).write_text('escaped')" % marker
            parent = "import subprocess,sys,time; subprocess.Popen([sys.executable,'-c',%r]); print('ready',flush=True); time.sleep(20)" % child
            output, errors = Path(directory) / "out", Path(directory) / "err"
            result = []
            worker = threading.Thread(target=lambda: result.append(instance.monitor(
                [sys.executable, "-c", parent], directory, subprocess.DEVNULL, output, errors, 10)))
            worker.start()
            try:
                deadline = time.monotonic() + 5
                while (not output.exists() or output.stat().st_size == 0) and time.monotonic() < deadline:
                    worker.join(0.02)
                self.assertTrue(output.exists() and output.stat().st_size > 0, "Parent did not spawn child")
                instance.cancel.set()
                worker.join(5)
                self.assertFalse(worker.is_alive())
                self.assertEqual(result[0][0], "CANCELLED")
                # Wait for the child's intended write, not for the cancelled parent.
                threading.Event().wait(1.2)
                self.assertFalse(Path(marker).exists(), "Descendant survived cancellation")
            finally:
                instance.cancel.set()
                worker.join(5)


class HTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = runner.JudgeServer(("127.0.0.1", 0), "private-test-token")
        cls.thread = threading.Thread(target=cls.server.serve_forever, kwargs={"poll_interval": 0.01})
        cls.thread.start()
        cls.port = cls.server.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.server.runner.request_cancel()
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(5)

    def request(self, method, path, body=None, headers=None, auth=True):
        request_headers = {"Origin": runner.SITE}
        if auth:
            request_headers["Authorization"] = "Bearer private-test-token"
        if headers:
            request_headers.update(headers)
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            connection.request(method, path, body=body, headers=request_headers)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), json.loads(response.read())
        finally:
            connection.close()

    def test_status_auth_cors_and_host(self):
        status, headers, data = self.request("GET", "/status")
        self.assertEqual(status, 200)
        self.assertEqual(data, {"version": 1, "capabilities": ["batch-v1"], "busy": False, "phase": "idle"})
        self.assertEqual(headers["Access-Control-Allow-Origin"], runner.SITE)
        self.assertEqual(headers["Access-Control-Allow-Private-Network"], "true")
        self.assertEqual(self.request("GET", "/status", auth=False)[0], 401)
        self.assertEqual(self.request("GET", "/status?token=private-test-token", auth=False)[0], 401)
        self.assertEqual(self.request("GET", "/status", headers={"Host": "evil.example"})[0], 403)
        self.assertEqual(self.request("GET", "/status", headers={"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.request("GET", "/status", headers={"Host": "localhost:" + str(self.port)})[0], 200)

    def test_options_only_allowed_origins_and_auth_not_required(self):
        for origin in runner.ALLOWED_ORIGINS:
            status, headers, _ = self.request("OPTIONS", "/run", headers={"Origin": origin}, auth=False)
            self.assertEqual(status, 200)
            self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
        self.assertEqual(self.request("OPTIONS", "/run", headers={"Origin": "null"}, auth=False)[0], 403)

    @unittest.skipUnless(shutil.which("g++"), "g++ is not installed")
    def test_real_http_run_streams_16_mib_input_and_answer(self):
        source = ('#include <cstdio>\n#ifdef _WIN32\n#include <fcntl.h>\n#include <io.h>\n#endif\n'
                  'int main(){\n#ifdef _WIN32\n_setmode(_fileno(stdin),_O_BINARY);'
                  '_setmode(_fileno(stdout),_O_BINARY);\n#endif\nchar b[65536]; size_t n; '
                  'while((n=fread(b,1,sizeof b,stdin))) fwrite(b,1,n,stdout);}')
        size = 16 * 1024 * 1024
        meta = metadata(code=source, mode="exact", timeLimit=5, inputSize=size, expectedSize=size)
        encoded = json.dumps(meta).encode("utf-8")
        chunk = b"bounded disk-backed upload and comparison.\n" * 1024
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=40)
        try:
            connection.putrequest("POST", "/run")
            connection.putheader("Authorization", "Bearer private-test-token")
            connection.putheader("Origin", runner.SITE)
            connection.putheader("Content-Length", str(4 + len(encoded) + size * 2))
            connection.endheaders()
            connection.send(struct.pack(">I", len(encoded)) + encoded)
            for _ in range(2):
                remaining = size
                while remaining:
                    part = chunk[:min(remaining, len(chunk))]
                    connection.send(part)
                    remaining -= len(part)
            response = connection.getresponse()
            result = json.loads(response.read())
            self.assertEqual(response.status, 200, result)
            self.assertEqual(result["verdict"], "AC", result)
            self.assertEqual(result["outputBytes"], size)
            self.assertGreater(result["elapsedMs"], 0)
        finally:
            connection.close()
        self.assertFalse(self.server.runner.status()["busy"])

    def test_metadata_lengths_and_size_limits(self):
        bodies = [(b"", 400), (struct.pack(">I", runner.MAX_METADATA + 1), 413),
                  (struct.pack(">I", 100) + b"{}", 400),
                  (struct.pack(">I", 1) + b"\xff", 400),
                  (payload(metadata(inputSize=10)), 400),
                  (payload(metadata(timeLimit=0)), 400),
                  (payload(metadata(expectedSize=runner.MAX_FILE + 1)), 413)]
        for body, expected_status in bodies:
            with self.subTest(expected_status=expected_status):
                status, _, data = self.request("POST", "/run", body)
                self.assertEqual(status, expected_status)
                self.assertIn("message", data)
        self.assertEqual(self.request("POST", "/run", b"", headers={"Content-Length": str(runner.MAX_REQUEST + 1)})[0], 413)
        self.assertEqual(self.request("POST", "/run", b"", headers={"Transfer-Encoding": "chunked"})[0], 400)

    def test_missing_length_and_truncated_body(self):
        for extra, expected_status in ((b"", 411), (b"Content-Length: 10\r\n", 400)):
            with socket.create_connection(("127.0.0.1", self.port), timeout=5) as connection:
                request = ("POST /run HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nAuthorization: Bearer private-test-token\r\n" % self.port).encode()
                connection.sendall(request + extra + b"\r\n")
                connection.shutdown(socket.SHUT_WR)
                response = http.client.HTTPResponse(connection)
                response.begin()
                self.assertEqual(response.status, expected_status)
                self.assertIn("message", json.loads(response.read()))
        self.assertFalse(self.server.runner.status()["busy"])

    def test_busy_cancel_and_tempfile_cleanup(self):
        directories = []
        def execute(meta, directory):
            directories.append(directory)
            self.assertEqual(Path(directory, "input.bin").read_bytes(), b"input")
            self.assertEqual(Path(directory, "expected.bin").read_bytes(), b"answer")
            self.server.runner.set_phase("running")
            self.server.runner.cancel.wait(5)
            return self.server.runner.result("CANCELLED")
        response = []
        with mock.patch.object(self.server.runner, "execute", execute):
            worker = threading.Thread(target=lambda: response.append(self.request("POST", "/run", payload(input_data=b"input", expected=b"answer"))))
            worker.start()
            try:
                deadline = time.monotonic() + 5
                while self.server.runner.status()["phase"] != "running" and time.monotonic() < deadline:
                    worker.join(0.01)
                self.assertEqual(self.server.runner.status()["phase"], "running")
                self.assertEqual(self.request("POST", "/run", payload())[0], 409)
                self.assertEqual(self.request("POST", "/cancel", auth=False)[0], 401)
                self.assertFalse(self.server.runner.cancel.is_set())
                self.assertEqual(self.request("POST", "/cancel")[0], 200)
                worker.join(5)
                self.assertFalse(worker.is_alive())
                self.assertEqual(response[0][2]["verdict"], "CANCELLED")
            finally:
                self.server.runner.request_cancel()
                worker.join(5)
        self.assertFalse(Path(directories[0]).exists())
        self.assertEqual(self.server.runner.status()["phase"], "idle")

    def test_disconnect_cancels_execution_and_cleans_directory(self):
        entered = threading.Event()
        completed = threading.Event()
        directories = []

        def execute(meta, directory):
            directories.append(directory)
            entered.set()
            self.server.runner.set_phase("running")
            self.server.runner.cancel.wait(5)
            completed.set()
            return self.server.runner.result("CANCELLED")

        with mock.patch.object(self.server.runner, "execute", execute):
            connection = socket.create_connection(("127.0.0.1", self.port), timeout=5)
            body = payload()
            headers = ("POST /run HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nAuthorization: Bearer private-test-token\r\nContent-Length: %d\r\n\r\n" % (self.port, len(body))).encode()
            try:
                connection.sendall(headers + body)
                self.assertTrue(entered.wait(5))
            finally:
                connection.close()
            self.assertTrue(completed.wait(5))
            self.assertTrue(self.server.runner.lock.acquire(timeout=5))
            self.server.runner.lock.release()
        self.assertFalse(Path(directories[0]).exists())
        self.assertFalse(self.server.runner.status()["busy"])

    @unittest.skipUnless(shutil.which("g++"), "g++ is not installed")
    def test_real_http_batch_ac_wa_ac_and_ce(self):
        source = '#include <cstdio>\nint main(){int n; scanf("%d",&n); printf("%d\\n",n*2);}'
        body = batch_payload([("one", b"2", b"4"), ("two", b"3", b"7"), ("three", b"4", b"8")], code=source)
        status, _, result = self.request("POST", "/batch", body)
        self.assertEqual(status, 200, result)
        self.assertEqual([item["verdict"] for item in result["results"]], ["AC", "WA", "AC"], result)
        self.assertEqual((result["total"], result["completed"], result["passed"]), (3, 3, 2))
        self.assertFalse(result["cancelled"])
        self.assertIsNone(result["compileResult"])
        status, _, result = self.request("POST", "/batch", batch_payload([("bad", b"", b"")], code="bad source"))
        self.assertEqual(status, 200)
        self.assertEqual(result["compileResult"]["verdict"], "CE")
        self.assertEqual(result["results"], [])
        self.assertFalse(result["cancelled"])

    def test_batch_upload_layout_auth_lengths_and_cleanup(self):
        directories = []
        def execute(meta, directory):
            directories.append(directory)
            self.assertEqual([case["name"] for case in meta["cases"]], ["a", "b"])
            for index, data, expected in ((1, b"one", b"1"), (2, b"two", b"22")):
                self.assertEqual(Path(directory, "input-%d.bin" % index).read_bytes(), data)
                self.assertEqual(Path(directory, "expected-%d.bin" % index).read_bytes(), expected)
            return self.server.runner.batch_result()
        body = batch_payload([("a", b"one", b"1"), ("b", b"two", b"22")])
        self.assertEqual(self.request("POST", "/batch", body, auth=False)[0], 401)
        with mock.patch.object(self.server.runner, "execute_batch", execute):
            status, _, result = self.request("POST", "/batch", body)
        self.assertEqual(status, 200)
        self.assertEqual(result["total"], 2)
        self.assertFalse(Path(directories[0]).exists())
        self.assertNotIn("batch", self.server.runner.status())
        invalid = [batch_payload([]), batch_payload([("a" * 201, b"", b"")]),
                   payload(batch_metadata([{"name": "a", "inputSize": 10, "expectedSize": 0}]))]
        for value in invalid:
            self.assertEqual(self.request("POST", "/batch", value)[0], 400)
        for endpoint, maximum in (("/run", runner.MAX_REQUEST), ("/batch", runner.MAX_BATCH_REQUEST)):
            self.assertEqual(self.request("POST", endpoint, b"", headers={"Content-Length": str(maximum + 1)})[0], 413)
        self.assertEqual(self.request("OPTIONS", "/batch", auth=False)[0], 200)

    def test_batch_status_cancel_retains_completed_result(self):
        entered = threading.Event()
        def execute(meta, directory):
            with self.server.runner.state_lock:
                self.server.runner.batch["results"].append({"index": 1, "name": "first", **self.server.runner.result("AC")})
                self.server.runner.batch["completed"] = 1
                self.server.runner.batch["currentIndex"] = 2
            self.server.runner.set_phase("running")
            entered.set()
            self.server.runner.cancel.wait(5)
            return self.server.runner.batch_result()
        responses = []
        body = batch_payload([("first", b"", b""), ("second", b"", b"")])
        with mock.patch.object(self.server.runner, "execute_batch", execute):
            worker = threading.Thread(target=lambda: responses.append(self.request("POST", "/batch", body)))
            worker.start()
            try:
                self.assertTrue(entered.wait(5))
                status, _, current = self.request("GET", "/status")
                self.assertEqual(current["batch"]["completed"], 1)
                self.assertEqual(current["batch"]["currentIndex"], 2)
                self.assertEqual(current["batch"]["results"][0]["verdict"], "AC")
                self.assertEqual(self.request("POST", "/run", payload())[0], 409)
                self.request("POST", "/cancel")
                worker.join(5)
                self.assertFalse(worker.is_alive())
                self.assertTrue(responses[0][2]["cancelled"])
                self.assertEqual(responses[0][2]["completed"], 1)
            finally:
                self.server.runner.request_cancel()
                worker.join(5)

    def test_batch_cancel_during_upload_and_disconnect_cleanup(self):
        for disconnect in (False, True):
            meta = batch_metadata([{"name": "a", "inputSize": 1000, "expectedSize": 0}])
            encoded = json.dumps(meta).encode()
            prefix = struct.pack(">I", len(encoded)) + encoded
            with socket.create_connection(("127.0.0.1", self.port), timeout=5) as connection:
                header = ("POST /batch HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nAuthorization: Bearer private-test-token\r\nContent-Length: %d\r\n\r\n" % (self.port, len(prefix) + 1000)).encode()
                connection.sendall(header + prefix + b"partial")
                deadline = time.monotonic() + 5
                while "batch" not in self.server.runner.status() and time.monotonic() < deadline:
                    threading.Event().wait(0.01)
                self.assertIn("batch", self.server.runner.status())
                if disconnect:
                    connection.shutdown(socket.SHUT_WR)
                else:
                    self.request("POST", "/cancel")
                response = http.client.HTTPResponse(connection)
                response.begin()
                result = json.loads(response.read())
                self.assertEqual(response.status, 400 if disconnect else 200)
                if not disconnect:
                    self.assertTrue(result["cancelled"])
                    self.assertEqual(result["results"], [])
                    self.assertEqual(result["compileResult"]["verdict"], "CANCELLED")
            self.assertFalse(self.server.runner.status()["busy"])

    def test_batch_disconnect_cancels_execution(self):
        entered = threading.Event()
        completed = threading.Event()
        directories = []
        def execute(meta, directory):
            directories.append(directory)
            entered.set()
            self.server.runner.cancel.wait(5)
            completed.set()
            return self.server.runner.batch_result()
        with mock.patch.object(self.server.runner, "execute_batch", execute):
            connection = socket.create_connection(("127.0.0.1", self.port), timeout=5)
            body = batch_payload([("a", b"", b"")])
            header = ("POST /batch HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nAuthorization: Bearer private-test-token\r\nContent-Length: %d\r\n\r\n" % (self.port, len(body))).encode()
            try:
                connection.sendall(header + body)
                self.assertTrue(entered.wait(5))
            finally:
                connection.close()
            self.assertTrue(completed.wait(5))
            self.assertTrue(self.server.runner.lock.acquire(timeout=5))
            self.server.runner.lock.release()
        self.assertFalse(Path(directories[0]).exists())

    def test_upload_timeout_recovers(self):
        with mock.patch.object(runner, "BODY_TIMEOUT", 0.1):
            with socket.create_connection(("127.0.0.1", self.port), timeout=5) as connection:
                request = ("POST /run HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nAuthorization: Bearer private-test-token\r\nContent-Length: 100\r\n\r\n" % self.port).encode()
                connection.sendall(request)
                response = http.client.HTTPResponse(connection)
                response.begin()
                self.assertEqual(response.status, 408)
                response.read()
        self.assertFalse(self.server.runner.status()["busy"])


class StartupTests(unittest.TestCase):
    def test_default_binding_token_url_and_browser(self):
        server = mock.Mock()
        server.serve_forever.side_effect = KeyboardInterrupt
        with mock.patch.object(runner, "JudgeServer", return_value=server) as factory, \
                mock.patch.object(runner.secrets, "token_urlsafe", return_value="private-token") as token, \
                mock.patch.object(runner.webbrowser, "open") as browser, \
                mock.patch("sys.stdout", new_callable=io.StringIO) as output:
            runner.main([])
            factory.assert_called_once_with(("127.0.0.1", 27123), "private-token", "g++")
            token.assert_called_once_with(32)
            url = runner.SITE + "/tools/judge/#port=27123&token=private-token"
            browser.assert_called_once_with(url)
            self.assertIn(url, output.getvalue())
            self.assertIn("NOT a security sandbox", output.getvalue())
            server.server_close.assert_called_once()

    def test_custom_port_compiler_and_no_browser(self):
        server = mock.Mock()
        server.serve_forever.side_effect = KeyboardInterrupt
        with mock.patch.object(runner, "JudgeServer", return_value=server) as factory, \
                mock.patch.object(runner.secrets, "token_urlsafe", return_value="secret"), \
                mock.patch.object(runner.webbrowser, "open") as browser, \
                mock.patch("sys.stdout", new_callable=io.StringIO):
            runner.main(["--port", "27124", "--compiler", "custom-g++", "--no-browser"])
            factory.assert_called_once_with(("127.0.0.1", 27124), "secret", "custom-g++")
            browser.assert_not_called()


@unittest.skipUnless(shutil.which("g++"), "g++ is not installed")
class CompilerIntegrationTests(unittest.TestCase):
    def execute(self, code, expected=b"", standard="c++17", mode="tokens", input_data=b""):
        instance = runner.Runner(shutil.which("g++"))
        instance.begin()
        try:
            with tempfile.TemporaryDirectory() as directory:
                Path(directory, "input.bin").write_bytes(input_data)
                Path(directory, "expected.bin").write_bytes(expected)
                return instance.execute(metadata(code=code, standard=standard, mode=mode), directory)
        finally:
            instance.finish()

    def test_real_gpp_ac_wa_and_ce(self):
        source = '#include <cstdio>\nint main(){int n; scanf("%d",&n); printf("%d\\n",n*2);}'
        result = self.execute(source, b"42", input_data=b"21\n")
        self.assertEqual(result["verdict"], "AC", result)
        self.assertEqual(self.execute(source, b"43", input_data=b"21\n")["verdict"], "WA")
        result = self.execute("this is not C++")
        self.assertEqual(result["verdict"], "CE")
        self.assertTrue(result["diagnostics"])
        self.assertIsNone(result["elapsedMs"])

    def test_real_gpp_batch_compiles_once_reuses_executable_and_isolates_cwd(self):
        source = ('#include <cstdio>\nint main(){FILE* f=fopen("marker","r"); '
                  'if(f){fclose(f); return 9;} f=fopen("marker","w"); fclose(f); '
                  'int n; scanf("%d",&n); printf("%d\\n",n*2);}')
        instance = runner.Runner(shutil.which("g++"))
        instance.begin()
        instance.begin_batch(3)
        calls = []
        original = instance.monitor
        def monitor(command, *args):
            calls.append(command)
            return original(command, *args)
        try:
            with tempfile.TemporaryDirectory() as directory, mock.patch.object(instance, "monitor", monitor):
                for index, data, expected in ((1, b"2", b"4"), (2, b"3", b"7"), (3, b"5", b"10")):
                    Path(directory, "input-%d.bin" % index).write_bytes(data)
                    Path(directory, "expected-%d.bin" % index).write_bytes(expected)
                result = instance.execute_batch(batch_metadata([{"name": str(i)} for i in range(3)], code=source), directory)
            self.assertEqual([item["verdict"] for item in result["results"]], ["AC", "WA", "AC"], result)
            self.assertEqual(sum("-O2" in command for command in calls), 1)
            self.assertEqual(len(calls), 4)
            self.assertEqual(calls[1], calls[2])
            self.assertEqual(calls[2], calls[3])
        finally:
            instance.finish()

    def test_real_gpp_standards_and_re(self):
        for standard in ("c++20", "c++23"):
            result = self.execute("int main(){return 7;}", standard=standard)
            self.assertEqual(result["verdict"], "RE", result)

    def test_real_gpp_legacy_standards(self):
        cpp11 = ("#include <vector>\nint main(){std::vector<int> v{1,1}; int sum=0;"
                 "for(int x: v) sum+=x; auto twice=[](int x){return x*2;}; return twice(sum)-4;}")
        cpp14 = ("int main(){auto twice=[](auto x){return x+x;}; return twice(0);}")
        result = self.execute(cpp11, standard="c++11")
        self.assertEqual(result["verdict"], "AC", result)
        result = self.execute(cpp14, standard="c++14")
        self.assertEqual(result["verdict"], "AC", result)
        result = self.execute(cpp14, standard="c++11")
        self.assertEqual(result["verdict"], "CE", result)


if __name__ == "__main__":
    unittest.main()
