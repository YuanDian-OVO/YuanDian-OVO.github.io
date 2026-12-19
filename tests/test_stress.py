"""Standalone stress bridge tests: python -m unittest discover -s tests -p test_stress.py -v."""
import contextlib
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "public/downloads/yuandian-stress.py"
SPEC = importlib.util.spec_from_file_location("yuandian_stress", SCRIPT)
stress = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(stress)
COMPILER = shutil.which("g++") or ("C:/mingw64/bin/g++.exe" if Path("C:/mingw64/bin/g++.exe").is_file() else None)
NEWLINE = b"\r\n" if os.name == "nt" else b"\n"
GENERATOR = '#include <cstdio>\nint main(int argc,char** argv){if(argc!=2||getchar()!=EOF)return 8;puts(argv[1]);}'
ECHO = '#include <cstdio>\nint main(){unsigned long long n;if(scanf("%llu",&n)!=1)return 9;printf("%llu\\n",n);}'
WRONG = '#include <cstdio>\nint main(){unsigned long long n;scanf("%llu",&n);printf("%llu\\n",n+1);}'
SLOW = '#include <chrono>\n#include <thread>\nint main(){std::this_thread::sleep_for(std::chrono::seconds(20));}'
FLOOD = '#include <cstdio>\nint main(){for(;;)fputs("abcdefghabcdefghabcdefghabcdefgh",stdout);}'


def metadata(**changes):
    value = {"generator": GENERATOR, "reference": ECHO, "candidate": ECHO, "standard": "c++17",
             "mode": "tokens", "rounds": 3, "seed": "42", "timeLimit": 1}
    value.update(changes)
    return value


def wait_for(predicate, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.02)
    return False


class BoundedReader(io.BytesIO):
    def read(self, size=-1):
        if not 0 <= size <= stress.CHUNK_SIZE:
            raise AssertionError("unbounded comparison read")
        return super().read(size)


class ValidationAndComparisonTests(unittest.TestCase):
    def test_validation_boundaries(self):
        for standard in ("c++11", "c++14", "c++17", "c++20", "c++23"):
            stress.validate_metadata(metadata(standard=standard, rounds=10000, seed="4294967295", timeLimit=60))
        invalid = [None, [], {}, metadata(generator=1), metadata(reference="\ud800"), metadata(candidate="x"*(stress.MAX_SOURCE+1)),
                   metadata(standard="gnu++17"), metadata(mode="no"), metadata(rounds=True), metadata(rounds=0),
                   metadata(rounds=10001), metadata(rounds=1.5), metadata(seed=42), metadata(seed="-1"),
                   metadata(seed="4294967296"), metadata(seed="1e2"), metadata(seed=" 1"), metadata(seed=""),
                   metadata(timeLimit=True), metadata(timeLimit=0), metadata(timeLimit=61), metadata(timeLimit=float("nan")),
                   metadata(timeLimit=float("inf")), metadata(timeLimit=10**1000)]
        for value in invalid:
            with self.subTest(value=repr(value)[:70]), self.assertRaises(stress.APIError):
                stress.validate_metadata(value)

    def test_streaming_exact_token_boundaries_and_previews(self):
        def compare(a, b, mode="tokens"):
            return stress.compare_streams(BoundedReader(a), BoundedReader(b), mode)
        self.assertIsNone(compare(b" \t1\r\n2\v3\f", b"1 2 3"))
        self.assertIsNotNone(compare("a\u00a0b".encode(), b"a b"))
        self.assertEqual(compare(b"a b", b"a"), {"index": 2, "expected": "b", "actual": ""})
        self.assertEqual(compare(b"abc", b"ab", "exact"), {"index": 3, "expected": "c", "actual": ""})
        self.assertEqual(compare(b"a\n", b"a\r\n", "exact")["index"], 2)
        huge = b"a" * (stress.CHUNK_SIZE*5+17)
        self.assertIsNone(compare(b" "+huge+b" x", huge+b"\t x"))
        difference = compare(huge+b"x", huge+b"y")
        self.assertEqual(difference["index"], 1)
        self.assertLessEqual(len(difference["expected"]), 160)
        self.assertEqual(compare(huge+b"x", huge+b"y", "exact")["index"], len(huge)+1)
        cancel = threading.Event(); cancel.set()
        with self.assertRaises(stress.Cancelled):
            stress.compare_streams(io.BytesIO(b"a"), io.BytesIO(b"a"), cancel=cancel)


@unittest.skipUnless(COMPILER, "g++ is not installed")
class CompilerTests(unittest.TestCase):
    def setUp(self):
        self.runner = stress.StressRunner(COMPILER)
        self.runner.begin()

    def tearDown(self):
        self.runner.cleanup()
        self.runner.finish()

    def execute(self, **changes):
        return self.runner.execute(metadata(**changes))

    def test_compile_once_many_ac_fresh_cwd_and_bounded_progress(self):
        clean = ('#include <cstdio>\nint main(){if(FILE*f=fopen("marker","r")){fclose(f);return 8;}'
                 'FILE*f=fopen("marker","w");fclose(f);unsigned long long n;scanf("%llu",&n);printf("%llu\\n",n);}')
        original = self.runner.monitor
        counts = {"compile": 0, "run": 0}
        def monitor(command, *args):
            counts["compile" if "-O2" in command else "run"] += 1
            return original(command, *args)
        with mock.patch.object(self.runner, "monitor", monitor):
            result = self.execute(reference=clean, candidate=clean, rounds=40)
        self.assertEqual(result["verdict"], "PASS", result)
        self.assertEqual(result["completed"], 40)
        self.assertEqual(counts, {"compile": 3, "run": 120})
        self.assertEqual(result["artifacts"], [])
        self.assertEqual(list(self.runner.directory.iterdir()), [])
        snapshot = self.runner.status()
        self.assertEqual(snapshot["tool"], "stress")
        self.assertEqual(set(snapshot["progress"]), {"completed", "round", "seed", "last"})
        snapshot["progress"]["last"]["round"] = -1
        self.assertEqual(self.runner.status()["progress"]["last"]["round"], 40)

    def test_real_gpp_legacy_standards_compile_all_three_programs(self):
        cpp11_generator = ('#include <cstdio>\nint main(int argc,char** argv){auto value=[](int x){return x;};'
                           'if(argc!=2)return 7;printf("%d\\n",value(42));return 0;}')
        cpp14_generator = cpp11_generator.replace("[](int x)", "[](auto x)")
        candidate = '#include <cstdio>\nint main(){int n=0;if(scanf("%d",&n)!=1)return 8;printf("%d\\n",n);return 0;}'
        result = self.execute(generator=cpp11_generator, candidate=candidate, standard="c++11", rounds=1)
        self.assertEqual(result["verdict"], "PASS", result)
        result = self.execute(generator=cpp14_generator, candidate=candidate, standard="c++14", rounds=1)
        self.assertEqual(result["verdict"], "PASS", result)
        result = self.execute(generator=cpp14_generator, candidate=candidate, standard="c++11", rounds=1)
        self.assertEqual((result["verdict"], result["stage"]), ("CE", "generator"))

    def test_reproducible_seed_wrap_stops_first_wa_with_latest_files(self):
        wrap = '#include <cstdio>\nint main(){unsigned long long n;scanf("%llu",&n);printf("%llu\\n",n==0?7:n);}'
        for _ in range(2):
            result = self.execute(candidate=wrap, seed="4294967294", rounds=5)
            self.assertEqual((result["verdict"], result["completed"], result["round"], result["seed"], result["stage"]),
                             ("WA", 2, 3, "0", "compare"))
            self.assertEqual((self.runner.directory / "input.txt").read_bytes(), b"0" + NEWLINE)
            self.assertEqual((self.runner.directory / "expected.txt").read_bytes(), b"0" + NEWLINE)
            self.assertEqual((self.runner.directory / "actual.txt").read_bytes(), b"7" + NEWLINE)
            self.assertEqual(result["difference"], {"index": 1, "expected": "0", "actual": "7"})
            self.assertEqual(result["last"]["seed"], "4294967295")
            self.assertEqual([a["name"] for a in result["artifacts"]], list(stress.ARTIFACT_NAMES))
            self.assertEqual(sorted(p.name for p in self.runner.directory.iterdir()), sorted(stress.ARTIFACT_NAMES))

    def test_exact_vs_tokens(self):
        spaces = '#include <cstdio>\nint main(){unsigned long long n;scanf("%llu",&n);printf(" %llu ",n);}'
        self.assertEqual(self.execute(candidate=spaces, rounds=1)["verdict"], "PASS")
        result = self.execute(candidate=spaces, rounds=1, mode="exact")
        self.assertEqual(result["verdict"], "WA")
        self.assertEqual(result["difference"]["index"], 1)

    def test_ce_identifies_each_stage_and_has_no_round(self):
        for stage in ("generator", "reference", "candidate"):
            with self.subTest(stage=stage):
                result = self.execute(**{stage: "this is not C++"})
                self.assertEqual((result["verdict"], result["stage"], result["round"], result["seed"]), ("CE", stage, None, None))
                self.assertEqual(result["completed"], 0)
                self.assertTrue(result["diagnostics"])
                self.assertEqual(result["artifacts"], [])

    def test_binary_bytes_preserved_through_files_and_exact_compare(self):
        binary = ('#include <cstdio>\n#ifdef _WIN32\n#include <fcntl.h>\n#include <io.h>\n#endif\n'
                  'int main(){\n#ifdef _WIN32\n_setmode(_fileno(stdout),_O_BINARY);\n#endif\n'
                  'unsigned char x[]={0,255,10,13,26,0};fwrite(x,1,sizeof(x),stdout);}')
        echo_binary = ('#include <cstdio>\n#ifdef _WIN32\n#include <fcntl.h>\n#include <io.h>\n#endif\n'
                       'int main(){\n#ifdef _WIN32\n_setmode(_fileno(stdin),_O_BINARY);_setmode(_fileno(stdout),_O_BINARY);\n#endif\n'
                       'int c;while((c=getchar())!=EOF)putchar(c);}')
        result = self.execute(generator=binary, reference=echo_binary, candidate="int main(){}", rounds=1, mode="exact")
        self.assertEqual(result["verdict"], "WA")
        expected = bytes((0,255,10,13,26,0))
        self.assertEqual((self.runner.directory/"input.txt").read_bytes(), expected)
        self.assertEqual((self.runner.directory/"expected.txt").read_bytes(), expected)
        self.assertEqual(result["artifacts"], [{"name": "input.txt", "bytes": 6}, {"name": "expected.txt", "bytes": 6}, {"name": "actual.txt", "bytes": 0}])

    def test_re_each_stage(self):
        for stage in ("generator", "reference", "candidate"):
            with self.subTest(stage=stage):
                result = self.execute(**{stage: '#include <cstdio>\nint main(){fputs("failure",stderr);return 7;}'})
                self.assertEqual((result["verdict"], result["stage"], result["round"]), ("RE", stage, 1))
                self.assertEqual(result["diagnostics"], "failure")
                self.assertEqual(len(result["artifacts"]), ("generator", "reference", "candidate").index(stage)+1)

    def test_tle_ole_each_stage_capped_stdout_and_stderr(self):
        for stage in ("generator", "reference", "candidate"):
            with self.subTest(stage=stage):
                result = self.execute(**{stage: SLOW})
                self.assertEqual((result["verdict"], result["stage"]), ("TLE", stage))
                with mock.patch.object(stress, "MAX_STDOUT", 8192):
                    result = self.execute(**{stage: FLOOD})
                self.assertEqual((result["verdict"], result["stage"]), ("OLE", stage))
                self.assertLessEqual(max(a["bytes"] for a in result["artifacts"]), 8192)
        flood_err = FLOOD.replace("stdout", "stderr")
        with mock.patch.object(stress, "MAX_STDERR", 4096):
            result = self.execute(candidate=flood_err)
        self.assertEqual(result["verdict"], "OLE")
        self.assertLessEqual(len(result["diagnostics"].encode()), 4096)

    def test_actual_64_mib_generator_limit_is_capped_on_disk(self):
        source = '#include <cstdio>\nint main(){static char block[65536]={};for(int i=0;i<1025;++i)fwrite(block,1,sizeof(block),stdout);}'
        result = self.execute(generator=source, rounds=1, timeLimit=5)
        self.assertEqual((result["verdict"], result["stage"]), ("OLE", "generator"))
        self.assertEqual(result["artifacts"], [{"name": "input.txt", "bytes": 64*1024*1024}])

    def test_cancel_retains_partial_files_and_completed_round(self):
        delayed = '#include <cstdio>\n#include <thread>\n#include <chrono>\nint main(){unsigned n;scanf("%u",&n);printf("%u\\n",n);fflush(stdout);if(n==43)std::this_thread::sleep_for(std::chrono::seconds(20));}'
        results = []
        worker = threading.Thread(target=lambda: results.append(self.execute(candidate=delayed)))
        worker.start()
        try:
            self.assertTrue(wait_for(lambda: self.runner.status()["phase"] == "candidate" and self.runner.status()["progress"]["round"] == 2))
            self.runner.request_cancel(); self.runner.request_cancel()
        finally:
            self.runner.request_cancel(); worker.join(15)
        self.assertFalse(worker.is_alive())
        self.assertEqual((results[0]["verdict"], results[0]["completed"], results[0]["round"]), ("CANCELLED", 1, 2))
        self.assertEqual(len(results[0]["artifacts"]), 3)
        # On Windows immediate cleanup fails if any inherited handle is alive.
        self.runner.cleanup()


class ProcessTreeTests(unittest.TestCase):
    def test_compile_cancel_and_timeout_have_stage_and_no_round(self):
        for reason, verdict in (("CANCELLED", "CANCELLED"), ("TLE", "CE"), ("OLE", "CE")):
            runner = stress.StressRunner(); runner.begin()
            def monitor(command, directory, source, output, errors, limit):
                self.assertEqual(limit, 30)
                Path(output).write_bytes(b"")
                Path(errors).write_bytes(b"compiler diagnostic")
                return reason, 1, 1
            try:
                with mock.patch.object(runner, "monitor", monitor):
                    result = runner.execute(metadata())
                self.assertEqual((result["verdict"], result["stage"], result["round"], result["seed"]), (verdict, "generator", None, None))
                self.assertEqual(result["diagnostics"], "compiler diagnostic")
            finally:
                runner.cleanup(); runner.finish()

    def test_cancel_descendants_and_immediate_handle_release(self):
        runner = stress.StressRunner()
        runner.begin()
        with tempfile.TemporaryDirectory() as directory:
            output, errors = Path(directory)/"out", Path(directory)/"err"
            script = ('import subprocess,sys,time; '
                      'subprocess.Popen([sys.executable,"-c","import time; time.sleep(20)"]); '
                      'print("ready",flush=True); time.sleep(20)')
            result = []
            worker = threading.Thread(target=lambda: result.append(runner.monitor(
                [sys.executable, "-c", script], directory, subprocess.DEVNULL, output, errors, 15)))
            worker.start()
            try:
                self.assertTrue(wait_for(lambda: output.exists() and errors.exists()))
                time.sleep(0.2)
                runner.request_cancel()
            finally:
                runner.request_cancel(); worker.join(15)
            self.assertFalse(worker.is_alive())
            self.assertEqual(result[0][0], "CANCELLED")
            output.unlink(); errors.unlink()
        runner.finish()

    def test_parent_exit_does_not_leave_descendant_holding_pipes(self):
        runner = stress.StressRunner(); runner.begin()
        try:
            with tempfile.TemporaryDirectory() as directory:
                started = time.monotonic()
                script = 'import subprocess,sys; subprocess.Popen([sys.executable,"-c","import time; time.sleep(20)"])'
                runner.monitor([sys.executable, "-c", script], directory, subprocess.DEVNULL,
                               Path(directory)/"out", Path(directory)/"err", 3)
                self.assertLess(time.monotonic()-started, 5)
        finally:
            runner.finish()


class HTTPTests(unittest.TestCase):
    def setUp(self):
        self.server = stress.StressServer(("127.0.0.1", 0), "test-private-token", COMPILER or "g++")
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.port = self.server.server_address[1]

    def tearDown(self):
        self.server.runner.request_cancel()
        self.server.shutdown(); self.server.server_close(); self.thread.join(5)

    def request(self, method, path, body=None, headers=None, auth=True, raw=False):
        values = {"Origin": stress.SITE}
        if auth:
            values["Authorization"] = "Bearer test-private-token"
        values.update(headers or {})
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=45)
        try:
            connection.request(method, path, body=body, headers=values)
            response = connection.getresponse()
            data = response.read()
            return response.status, dict(response.getheaders()), data if raw else json.loads(data)
        finally:
            connection.close()

    def test_status_auth_host_origins_and_preflight_pna(self):
        self.assertEqual(self.request("GET", "/status")[2], {"version": 1, "tool": "stress", "busy": False, "phase": "idle"})
        for path in ("/status", "/artifact?name=input.txt"):
            self.assertEqual(self.request("GET", path, auth=False)[0], 401)
        self.assertEqual(self.request("POST", "/cancel", auth=False)[0], 401)
        for host in ("evil.test", "127.0.0.1", "localhost:1", "127.0.0.1:"+str(self.port)+".evil"):
            self.assertEqual(self.request("GET", "/status", headers={"Host": host})[0], 403)
        for origin in ("null", "https://evil.test", stress.SITE+".evil"):
            self.assertEqual(self.request("GET", "/status", headers={"Origin": origin})[0], 403)
        for origin in stress.ALLOWED_ORIGINS:
            status, headers, _ = self.request("OPTIONS", "/stress", auth=False, headers={"Origin": origin})
            self.assertEqual(status, 200)
            self.assertEqual(headers["Access-Control-Allow-Origin"], origin)
            self.assertEqual(headers["Access-Control-Allow-Private-Network"], "true")
        self.assertEqual(self.request("OPTIONS", "/stress", auth=False, headers={"Origin": ""})[0], 403)
        self.assertEqual(self.request("POST", "/cancel")[0], 200)
        self.assertEqual(self.request("POST", "/cancel", body=b"x")[0], 413)

    def test_oversized_malformed_json_validation_and_lengths(self):
        self.assertEqual(self.request("POST", "/stress", headers={"Content-Length": str(stress.MAX_REQUEST+1)})[0], 413)
        for body in (b"{", b"[]", b"null", b"\xff", b"{\"seed\": NaN}", json.dumps(metadata(seed="4294967296")).encode()):
            self.assertEqual(self.request("POST", "/stress", body=body)[0], 400)
        self.assertEqual(self.request("POST", "/stress", headers={"Transfer-Encoding": "chunked"})[0], 400)
        for length in ("-1", "x", "1,1"):
            self.assertEqual(self.request("POST", "/stress", headers={"Content-Length": length})[0], 400)
        self.assertFalse(self.server.runner.status()["busy"])

    def test_raw_duplicate_headers_missing_length_and_body_deadline(self):
        def send(extra, body=b""):
            with socket.create_connection(("127.0.0.1", self.port), timeout=5) as sock:
                request = ("POST /stress HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nAuthorization: Bearer test-private-token\r\n" % self.port).encode()+extra+b"\r\n"+body
                sock.sendall(request)
                return sock.recv(4096).split(b"\r\n", 1)[0]
        self.assertIn(b"411", send(b""))
        self.assertIn(b"400", send(b"Content-Length: 1\r\nContent-Length: 1\r\n", b"x"))
        self.assertIn(b"403", send(b"Host: localhost:%d\r\nContent-Length: 0\r\n" % self.port))
        self.assertIn(b"401", send(b"Authorization: Bearer test-private-token\r\nContent-Length: 0\r\n"))
        self.assertIn(b"403", send(b"Origin: "+stress.SITE.encode()+b"\r\nOrigin: "+stress.SITE.encode()+b"\r\nContent-Length: 0\r\n"))
        with mock.patch.object(stress, "BODY_TIMEOUT", 0.15):
            self.assertIn(b"408", send(b"Content-Length: 10\r\n", b"{"))
        self.assertFalse(self.server.runner.status()["busy"])

    def test_artifact_whitelist_auth_idle_cleanup_and_invalid_start_retention(self):
        runner = self.server.runner
        runner.directory = Path(tempfile.mkdtemp(prefix="yuandian-stress-test-"))
        (runner.directory/"input.txt").write_bytes(b"retained")
        status, headers, data = self.request("GET", "/artifact?name=input.txt", raw=True)
        self.assertEqual((status, data), (200, b"retained"))
        self.assertIn('filename="input.txt"', headers["Content-Disposition"])
        for name in ("../input.txt", "%2e%2e%2finput.txt", "main.cpp", "C:/windows/win.ini", "", "input.txt&name=actual.txt"):
            self.assertEqual(self.request("GET", "/artifact?name="+name)[0], 400)
        self.assertEqual(self.request("GET", "/artifact?name=expected.txt")[0], 404)
        self.assertEqual(self.request("POST", "/stress", body=b"{}")[0], 400)
        self.assertEqual(self.request("GET", "/artifact?name=input.txt", raw=True)[2], b"retained")
        # Response bytes may reach this client just before the download thread
        # releases its operation lock; do not accidentally ignore failed admission.
        self.assertTrue(wait_for(runner.begin))
        try:
            self.assertEqual(self.request("GET", "/artifact?name=input.txt")[0], 409)
            self.assertEqual(self.request("POST", "/stress", body=json.dumps(metadata()).encode())[0], 409)
        finally:
            runner.finish()
        old_directory = runner.directory
        with mock.patch.object(runner, "monitor", side_effect=FileNotFoundError):
            status, _, result = self.request("POST", "/stress", body=json.dumps(metadata()).encode())
        self.assertEqual((status, result["verdict"]), (200, "ERROR"))
        self.assertFalse(old_directory.exists())
        directory = runner.directory
        self.server.shutdown()
        self.server.server_close()
        self.assertFalse(directory.exists())

    def test_final_response_broken_pipe_cleans_before_unlock(self):
        runner = self.server.runner
        directories = []
        def execute(meta):
            runner.cleanup()
            runner.directory = Path(tempfile.mkdtemp(prefix="yuandian-stress-write-test-"))
            directories.append(runner.directory)
            (runner.directory/"input.txt").write_bytes(b"partial")
            return {"verdict": "CANCELLED"}
        with mock.patch.object(runner, "execute", execute), mock.patch.object(stress.StressHandler, "_json", return_value=False):
            sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
            try:
                body = json.dumps(metadata()).encode()
                headers = ("POST /stress HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nAuthorization: Bearer test-private-token\r\nContent-Length: %d\r\n\r\n" % (self.port,len(body))).encode()
                sock.sendall(headers+body)
                self.assertTrue(wait_for(lambda: bool(directories) and not runner.status()["busy"]))
                self.assertFalse(directories[0].exists())
                self.assertIsNone(runner.directory)
            finally:
                sock.close()

    @unittest.skipUnless(COMPILER, "g++ is not installed")
    def test_real_http_wa_artifact_and_pass_cleanup(self):
        code, _, result = self.request("POST", "/stress", body=json.dumps(metadata(candidate=WRONG)).encode())
        self.assertEqual((code, result["verdict"], result["completed"]), (200, "WA", 0))
        self.assertEqual(self.request("GET", "/artifact?name=input.txt", raw=True)[2], b"42" + NEWLINE)
        self.assertEqual(self.request("GET", "/artifact?name=actual.txt", raw=True)[2], b"43" + NEWLINE)
        old_directory = self.server.runner.directory
        self.assertEqual(self.request("POST", "/stress", body=json.dumps(metadata()).encode())[2]["verdict"], "PASS")
        self.assertFalse(old_directory.exists())
        self.assertEqual(self.request("GET", "/artifact?name=input.txt")[0], 404)

    @unittest.skipUnless(COMPILER, "g++ is not installed")
    def test_http_cancel_and_concurrent_busy(self):
        result = []
        worker = threading.Thread(target=lambda: result.append(self.request("POST", "/stress", body=json.dumps(metadata(candidate=SLOW, timeLimit=30)).encode())))
        worker.start()
        try:
            self.assertTrue(wait_for(lambda: self.server.runner.status()["phase"] == "candidate"))
            self.assertEqual(self.request("POST", "/stress", body=json.dumps(metadata()).encode())[0], 409)
            self.assertEqual(self.request("GET", "/artifact?name=input.txt")[0], 409)
            self.assertEqual(self.request("POST", "/cancel")[0], 200)
        finally:
            self.server.runner.request_cancel(); worker.join(15)
        self.assertFalse(worker.is_alive())
        self.assertEqual(result[0][2]["verdict"], "CANCELLED")
        self.assertEqual(self.request("GET", "/artifact?name=input.txt", raw=True)[2], b"42" + NEWLINE)

    @unittest.skipUnless(COMPILER, "g++ is not installed")
    def test_disconnect_cancels_and_removes_owned_directory(self):
        body = json.dumps(metadata(candidate=SLOW, timeLimit=30)).encode()
        sock = socket.create_connection(("127.0.0.1", self.port), timeout=5)
        headers = ("POST /stress HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nAuthorization: Bearer test-private-token\r\nContent-Length: %d\r\n\r\n" % (self.port, len(body))).encode()
        sock.sendall(headers+body)
        try:
            self.assertTrue(wait_for(lambda: self.server.runner.status()["phase"] == "candidate"))
            directory = self.server.runner.directory
        finally:
            sock.close()
        self.assertTrue(wait_for(lambda: not self.server.runner.status()["busy"]))
        self.assertFalse(directory.exists())
        self.assertIsNone(self.server.runner.directory)


class CLITests(unittest.TestCase):
    def test_defaults_url_token_warning_and_browser(self):
        server = mock.Mock()
        server.serve_forever.side_effect = KeyboardInterrupt
        with mock.patch.object(stress, "StressServer", return_value=server) as factory, \
                mock.patch.object(stress.secrets, "token_urlsafe", return_value="secret") as token, \
                mock.patch.object(stress.webbrowser, "open") as browser, \
                mock.patch("sys.stdout", new_callable=io.StringIO) as output:
            stress.main([])
        factory.assert_called_once_with(("127.0.0.1", 27124), "secret", "g++")
        token.assert_called_once_with(32)
        browser.assert_called_once_with(stress.SITE+"/tools/stress/#port=27124&token=secret")
        self.assertIn("NOT a security sandbox", output.getvalue())
        server.server_close.assert_called_once()

    def test_flags_no_browser_and_bad_ports(self):
        server = mock.Mock(); server.serve_forever.side_effect = KeyboardInterrupt
        with mock.patch.object(stress, "StressServer", return_value=server) as factory, \
                mock.patch.object(stress.webbrowser, "open") as browser, \
                mock.patch("sys.stdout", new_callable=io.StringIO):
            stress.main(["--port", "27777", "--compiler", "custom", "--no-browser"])
        self.assertEqual(factory.call_args.args[0], ("127.0.0.1", 27777))
        self.assertEqual(factory.call_args.args[2], "custom")
        browser.assert_not_called()
        for port in ("0", "65536"):
            with mock.patch("sys.stderr", new_callable=io.StringIO), self.assertRaises(SystemExit):
                stress.main(["--port", port])


if __name__ == "__main__":
    unittest.main()
