#!/usr/bin/env python3
"""Local C++ judge bridge (Python 3 standard library only).

Only run code you trust. Programs execute on YOUR computer with YOUR user
permissions. This runner is NOT a security sandbox. Large input, expected
answers, output, and comparisons are streamed through temporary disk files.

POST /run: uint32 big-endian metadata byte length, UTF-8 JSON metadata,
inputSize raw bytes, expectedSize raw bytes. POST /batch uses the same prefix
with cases:[{name,inputSize,expectedSize}], followed by each input/answer pair.
It compiles once and runs up to 100 cases sequentially in fresh working dirs.
GET /status advertises batch-v1 and returns completed results while active.
Every GET/POST needs the startup Bearer token; the token belongs in the URL
fragment, never a request URL.
"""

import argparse
import contextlib
import copy
import ctypes
import hmac
import http.server
import json
import math
import os
from pathlib import Path
import re
import secrets
import select
import signal
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.parse
import webbrowser

VERSION = 1
DEFAULT_PORT = 27123
SITE = "https://yuandian-ovo.ccwu.cc"
ALLOWED_ORIGINS = frozenset((SITE, "http://127.0.0.1:5180", "http://localhost:5180",
                             "http://localhost:4321", "http://127.0.0.1:4321"))
MAX_METADATA = 2 * 1024 * 1024
MAX_SOURCE = 1024 * 1024
SUPPORTED_STANDARDS = ("c++11", "c++14", "c++17", "c++20", "c++23")
MAX_FILE = 512 * 1024 * 1024
MAX_REQUEST = 4 + MAX_METADATA + 2 * MAX_FILE
MAX_CASES = 100
MAX_BATCH_BYTES = 2 * 1024 * 1024 * 1024
MAX_BATCH_REQUEST = 4 + MAX_METADATA + MAX_BATCH_BYTES
MAX_STDOUT = 256 * 1024 * 1024
MAX_STDERR = 2 * 1024 * 1024
MAX_DIAGNOSTICS = 16 * 1024
CHUNK_SIZE = 64 * 1024
BODY_TIMEOUT = 30
UPLOAD_TIMEOUT = 30 * 60
COMPILE_TIMEOUT = 30
POLL_INTERVAL = 0.01
_ASCII_PARTS = re.compile(rb"[^ \t\r\n\v\f]+|[ \t\r\n\v\f]+")
_ASCII_SPACE = b" \t\r\n\v\f"


class APIError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class Cancelled(Exception):
    pass


def validate_metadata(metadata):
    """Validate the wire fields without accepting bools as JSON numbers."""
    if not isinstance(metadata, dict):
        raise APIError(400, "Metadata must be a JSON object.")
    required = ("code", "standard", "mode", "timeLimit", "inputSize", "expectedSize")
    if any(key not in metadata for key in required):
        raise APIError(400, "Missing required metadata field.")
    if not isinstance(metadata["code"], str):
        raise APIError(400, "code must be a string.")
    try:
        source = metadata["code"].encode("utf-8")
    except UnicodeError:
        raise APIError(400, "code must contain valid Unicode.") from None
    if len(source) > MAX_SOURCE:
        raise APIError(413, "Source exceeds 1 MiB.")
    if metadata["standard"] not in SUPPORTED_STANDARDS:
        raise APIError(400, "Unsupported C++ standard.")
    if metadata["mode"] not in ("tokens", "exact"):
        raise APIError(400, "mode must be tokens or exact.")
    limit = metadata["timeLimit"]
    if type(limit) not in (int, float) or not 1 <= limit <= 60 or not math.isfinite(limit):
        raise APIError(400, "timeLimit must be a finite number from 1 to 60 seconds.")
    for key in ("inputSize", "expectedSize"):
        value = metadata[key]
        if type(value) is not int or value < 0:
            raise APIError(400, key + " must be a nonnegative integer.")
        if value > MAX_FILE:
            raise APIError(413, key + " exceeds 512 MiB.")
    return metadata


def validate_batch_metadata(metadata):
    """Batch fields share /run limits; declared raw bytes are capped cumulatively."""
    if not isinstance(metadata, dict):
        raise APIError(400, "Metadata must be a JSON object.")
    validate_metadata({**metadata, "inputSize": 0, "expectedSize": 0})
    cases = metadata.get("cases")
    if not isinstance(cases, list) or not 1 <= len(cases) <= MAX_CASES:
        raise APIError(400, "cases must contain 1 to 100 cases.")
    total = 0
    for case in cases:
        if not isinstance(case, dict):
            raise APIError(400, "Every case must be an object.")
        name = case.get("name")
        if not isinstance(name, str) or len(name) > 200:
            raise APIError(400, "Case name must be a string of at most 200 characters.")
        try:
            name.encode("utf-8")
        except UnicodeError:
            raise APIError(400, "Case name must contain valid Unicode.") from None
        for key in ("inputSize", "expectedSize"):
            value = case.get(key)
            if type(value) is not int or value < 0:
                raise APIError(400, "Case " + key + " must be a nonnegative integer.")
            if value > MAX_FILE:
                raise APIError(413, "Case " + key + " exceeds 512 MiB.")
            total += value
    if total > MAX_BATCH_BYTES:
        raise APIError(413, "Batch input and expected answers exceed 2 GiB in total.")
    return metadata


def _preview(data):
    return data.decode("utf-8", errors="replace")[:160]


def _check_cancel(cancel):
    if cancel is not None and cancel.is_set():
        raise Cancelled()


def _token_parts(stream, cancel=None):
    """Yield bounded token fragments and None boundaries, even for huge tokens."""
    in_token = False
    while True:
        _check_cancel(cancel)
        chunk = stream.read(CHUNK_SIZE)
        if not chunk:
            break
        for match in _ASCII_PARTS.finditer(chunk):
            part = match.group()
            if part[0] in _ASCII_SPACE:
                if in_token:
                    yield None
                    in_token = False
            else:
                in_token = True
                yield part
    if in_token:
        yield None


class _Token:
    def __init__(self, iterator):
        self.iterator = iterator
        self.part = next(iterator, None)
        self.exists = self.part is not None
        self.sample = bytearray()
        self.offset = 0
        self._sample()

    def _sample(self):
        if self.part is not None and len(self.sample) < 640:
            self.sample.extend(self.part[:640 - len(self.sample)])

    def advance(self, count):
        self.offset += count
        if self.offset == len(self.part):
            self.part = next(self.iterator)
            self.offset = 0
            self._sample()

    def drain(self):
        while self.part is not None:
            self.advance(len(self.part) - self.offset)


def compare_streams(expected, actual, mode="tokens", cancel=None):
    """Return None for equality or a one-based bounded difference description."""
    if mode == "exact":
        offset = 0
        while True:
            _check_cancel(cancel)
            left, right = expected.read(CHUNK_SIZE), actual.read(CHUNK_SIZE)
            if left != right:
                common = min(len(left), len(right))
                index = next((i for i in range(common) if left[i] != right[i]), common)
                return {"index": offset + index + 1,
                        "expected": _preview(left[index:index + 640]),
                        "actual": _preview(right[index:index + 640])}
            if not left:
                return None
            offset += len(left)
    if mode != "tokens":
        raise ValueError("Unknown comparison mode")
    left_parts, right_parts = _token_parts(expected, cancel), _token_parts(actual, cancel)
    index = 1
    while True:
        _check_cancel(cancel)
        left, right = _Token(left_parts), _Token(right_parts)
        if not left.exists and not right.exists:
            return None
        equal = left.exists == right.exists
        while left.part is not None and right.part is not None:
            count = min(len(left.part) - left.offset, len(right.part) - right.offset)
            if left.part[left.offset:left.offset + count] != right.part[right.offset:right.offset + count]:
                equal = False
            left.advance(count)
            right.advance(count)
        if left.part is not None or right.part is not None:
            equal = False
        left.drain()
        right.drain()
        if not equal:
            return {"index": index, "expected": _preview(left.sample), "actual": _preview(right.sample)}
        index += 1


class ProcessTree:
    """POSIX process group / Windows kill-on-close Job Object."""
    def __init__(self, command, **kwargs):
        self.job = None
        self.kernel = None
        if os.name == "nt":
            kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            kwargs["start_new_session"] = True
        self.process = subprocess.Popen(command, shell=False, **kwargs)
        if os.name == "nt":
            self._assign_windows_job()

    def _assign_windows_job(self):
        # A Job keeps descendants killable even after their parent has exited.
        from ctypes import wintypes

        class BasicLimit(ctypes.Structure):
            _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64),
                        ("PerJobUserTimeLimit", ctypes.c_int64),
                        ("LimitFlags", wintypes.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                        ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wintypes.DWORD),
                        ("Affinity", ctypes.c_size_t), ("PriorityClass", wintypes.DWORD),
                        ("SchedulingClass", wintypes.DWORD)]

        class IOCounts(ctypes.Structure):
            _fields_ = [(name, ctypes.c_uint64) for name in
                        ("ReadOperationCount", "WriteOperationCount", "OtherOperationCount",
                         "ReadTransferCount", "WriteTransferCount", "OtherTransferCount")]

        class ExtendedLimit(ctypes.Structure):
            _fields_ = [("BasicLimitInformation", BasicLimit), ("IoInfo", IOCounts),
                        ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        kernel.CreateJobObjectW.restype = wintypes.HANDLE
        kernel.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        kernel.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.QueryInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p,
                                                    wintypes.DWORD, ctypes.c_void_p]
        job = kernel.CreateJobObjectW(None, None)
        limits = ExtendedLimit()
        limits.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if job and kernel.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
            if kernel.AssignProcessToJobObject(job, wintypes.HANDLE(int(self.process._handle))):
                self.job, self.kernel = job, kernel
                return
        if job:
            kernel.CloseHandle(job)
        # Nested-job restrictions on older hosts: taskkill remains the fallback.

    def close(self):
        if os.name == "nt":
            if self.job is not None:
                class Accounting(ctypes.Structure):
                    _fields_ = [("TotalUserTime", ctypes.c_int64), ("TotalKernelTime", ctypes.c_int64),
                                ("ThisPeriodTotalUserTime", ctypes.c_int64),
                                ("ThisPeriodTotalKernelTime", ctypes.c_int64),
                                ("TotalPageFaultCount", ctypes.c_uint32),
                                ("TotalProcesses", ctypes.c_uint32),
                                ("ActiveProcesses", ctypes.c_uint32),
                                ("TotalTerminatedProcesses", ctypes.c_uint32)]

                handles = []
                buffer = ctypes.create_string_buffer(8 + 65536 * ctypes.sizeof(ctypes.c_size_t))
                if self.kernel.QueryInformationJobObject(self.job, 3, buffer, ctypes.sizeof(buffer), None):
                    count = ctypes.c_uint32.from_buffer(buffer, 4).value
                    ids = (ctypes.c_size_t * count).from_buffer(buffer, 8)
                    for pid in ids:
                        handle = self.kernel.OpenProcess(0x100000, False, pid)  # SYNCHRONIZE
                        if handle:
                            handles.append(handle)
                try:
                    if not self.kernel.TerminateJobObject(self.job, 1):
                        raise ctypes.WinError(ctypes.get_last_error())
                    # TerminateJobObject is asynchronous. Waiting only for the parent
                    # lets descendants retain stdin/output handles during temp cleanup.
                    deadline = time.monotonic() + 10
                    while True:
                        info = Accounting()
                        if not self.kernel.QueryInformationJobObject(self.job, 1, ctypes.byref(info),
                                                                     ctypes.sizeof(info), None):
                            raise ctypes.WinError(ctypes.get_last_error())
                        if info.ActiveProcesses == 0:
                            break
                        if time.monotonic() >= deadline:
                            raise OSError("Timed out waiting for the Windows process job to terminate.")
                        time.sleep(0.005)
                    for handle in handles:
                        if self.kernel.WaitForSingleObject(handle, 10000) != 0:
                            raise OSError("Timed out waiting for a Windows descendant to exit.")
                finally:
                    for handle in handles:
                        self.kernel.CloseHandle(handle)
                    self.kernel.CloseHandle(self.job)
                    self.job = None
            elif self.process.poll() is None:
                subprocess.run(["taskkill", "/PID", str(self.process.pid), "/T", "/F"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, check=False)
        else:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(self.process.pid, signal.SIGKILL)
        if self.process.poll() is None:
            with contextlib.suppress(OSError):
                self.process.kill()
        self.process.wait()


class Runner:
    def __init__(self, compiler="g++"):
        self.compiler = compiler
        self.lock = threading.Lock()
        self.state_lock = threading.Lock()
        self.cancel = threading.Event()
        self.busy = False
        self.phase = "idle"
        self.batch = None

    def begin(self):
        if not self.lock.acquire(blocking=False):
            return False
        with self.state_lock:
            self.cancel.clear()
            self.busy, self.phase = True, "uploading"
            self.batch = None
        return True

    def finish(self):
        with self.state_lock:
            self.busy, self.phase = False, "idle"
            self.batch = None
        self.lock.release()

    def set_phase(self, phase):
        with self.state_lock:
            self.phase = phase

    def status(self):
        with self.state_lock:
            value = {"version": VERSION, "capabilities": ["batch-v1"],
                     "busy": self.busy, "phase": self.phase}
            if self.batch is not None:
                value["batch"] = copy.deepcopy(self.batch)
            return value

    def begin_batch(self, total):
        with self.state_lock:
            self.batch = {"total": total, "completed": 0, "currentIndex": None, "results": []}

    def batch_result(self, compile_result=None):
        with self.state_lock:
            results = copy.deepcopy(self.batch["results"])
            return {"results": results, "total": self.batch["total"], "completed": len(results),
                    "passed": sum(item["verdict"] == "AC" for item in results),
                    "cancelled": self.cancel.is_set() or any(item["verdict"] == "CANCELLED" for item in results)
                    or (compile_result is not None and compile_result["verdict"] == "CANCELLED"),
                    "compileResult": compile_result}

    def request_cancel(self):
        with self.state_lock:
            if self.busy:
                self.cancel.set()

    def monitor(self, command, directory, stdin, stdout_path, stderr_path, timeout):
        _check_cancel(self.cancel)
        with open(stdout_path, "wb") as output, open(stderr_path, "wb") as errors:
            started = time.monotonic()
            tree = ProcessTree(command, cwd=directory, stdin=stdin, stdout=output, stderr=errors)
            reason = None
            try:
                while True:
                    if self.cancel.is_set():
                        reason = "CANCELLED"
                    elif os.path.getsize(stdout_path) > MAX_STDOUT or os.path.getsize(stderr_path) > MAX_STDERR:
                        reason = "OLE"
                    elif tree.process.poll() is not None:
                        break
                    elif time.monotonic() - started >= timeout:
                        reason = "TLE"
                    if reason:
                        break
                    self.cancel.wait(POLL_INTERVAL)
                elapsed = (time.monotonic() - started) * 1000
            finally:
                tree.close()
            # Include a final check for programs that exit between polls.
            if not reason and (os.path.getsize(stdout_path) > MAX_STDOUT or os.path.getsize(stderr_path) > MAX_STDERR):
                reason = "OLE"
            return reason, tree.process.returncode, elapsed

    @staticmethod
    def result(verdict, elapsed=None, output_bytes=0, message="", diagnostics="", difference=None):
        value = {"verdict": verdict, "elapsedMs": elapsed, "outputBytes": output_bytes,
                 "message": message, "diagnostics": diagnostics}
        if difference is not None:
            value["difference"] = difference
        return value

    @staticmethod
    def diagnostics(path):
        with open(path, "rb") as stream:
            # Re-encoding the replacement-decoded string never exceeds 16 KiB.
            return stream.read(MAX_DIAGNOSTICS).decode("utf-8", "replace").encode("utf-8")[:MAX_DIAGNOSTICS].decode("utf-8", "ignore")

    def compile(self, metadata, directory):
        """Return (executable, None) on success, otherwise a bounded compile result."""
        directory = Path(directory)
        compile_out, compile_err = directory / "compiler.out", directory / "compiler.err"
        executable = directory / ("program.exe" if os.name == "nt" else "program")
        try:
            _check_cancel(self.cancel)
            (directory / "main.cpp").write_bytes(metadata["code"].encode("utf-8"))
            self.set_phase("compiling")
            reason, code, _ = self.monitor(
                [self.compiler, "-std=" + metadata["standard"], "-O2", "main.cpp", "-o", str(executable)],
                str(directory), subprocess.DEVNULL, compile_out, compile_err, COMPILE_TIMEOUT)
            diagnostic = self.diagnostics(compile_err)
            _check_cancel(self.cancel)
            if reason == "CANCELLED":
                return None, self.result("CANCELLED", message="Compilation cancelled.", diagnostics=diagnostic)
            if reason or code != 0:
                message = "Compilation timed out (30 seconds)." if reason == "TLE" else "Compilation failed."
                return None, self.result("CE", message=message, diagnostics=diagnostic)
            return executable, None
        except Cancelled:
            return None, self.result("CANCELLED", message="Compilation cancelled.")
        except FileNotFoundError:
            return None, self.result("ERROR", message="Compiler not found. Install G++ or use --compiler with its full path.")
        except OSError as error:
            return None, self.result("ERROR", message="Local compilation failed: " + type(error).__name__ + ".")

    def execute_case(self, metadata, directory, executable, input_path=None, expected_path=None):
        """Execute using an explicit working directory and streamed stdin/answer files."""
        directory = Path(directory)
        output, errors = directory / "stdout.bin", directory / "stderr.bin"
        input_path = Path(input_path) if input_path is not None else directory / "input.bin"
        expected_path = Path(expected_path) if expected_path is not None else directory / "expected.bin"
        elapsed = None
        try:
            _check_cancel(self.cancel)
            self.set_phase("running")
            with open(input_path, "rb") as input_stream:
                reason, code, elapsed = self.monitor([str(executable)], str(directory), input_stream,
                                                    output, errors, metadata["timeLimit"])
            size = output.stat().st_size
            diagnostic = self.diagnostics(errors)
            if reason:
                return self.result(reason, elapsed, size, {"CANCELLED": "Execution cancelled.",
                    "OLE": "Output limit exceeded.", "TLE": "Wall-clock time limit exceeded."}[reason], diagnostic)
            if code != 0:
                return self.result("RE", elapsed, size, "Program exited with code " + str(code) + ".", diagnostic)
            self.set_phase("comparing")
            with open(expected_path, "rb") as expected, open(output, "rb") as actual:
                difference = compare_streams(expected, actual, metadata["mode"], self.cancel)
            _check_cancel(self.cancel)
            return self.result("WA" if difference else "AC", elapsed, size,
                               "Output differs." if difference else "Output matches.", diagnostic, difference)
        except Cancelled:
            return self.result("CANCELLED", elapsed, output.stat().st_size if output.exists() else 0,
                               "Task cancelled.")
        except FileNotFoundError:
            return self.result("ERROR", elapsed, message="Local execution file was not found.")
        except OSError as error:
            return self.result("ERROR", elapsed, message="Local execution failed: " + type(error).__name__ + ".")

    def execute(self, metadata, directory):
        """Keep the version-1 single-case entry point and result shape."""
        executable, failure = self.compile(metadata, directory)
        return failure if failure is not None else self.execute_case(metadata, directory, executable)

    def execute_batch(self, metadata, directory):
        directory = Path(directory)
        executable, failure = self.compile(metadata, directory)
        if failure is not None:
            return self.batch_result(failure)
        for index, case in enumerate(metadata["cases"], 1):
            # Cancellation and admission of the next case share the same lock.
            with self.state_lock:
                if self.cancel.is_set():
                    break
                self.batch["currentIndex"] = index
            # Uploaded stdin/answers live outside the initially empty program cwd.
            with tempfile.TemporaryDirectory(prefix="work-" + str(index) + "-", dir=directory) as working:
                result = self.execute_case(metadata, working, executable,
                                           directory / ("input-" + str(index) + ".bin"),
                                           directory / ("expected-" + str(index) + ".bin"))
            # Release this case's uploads and output before starting the next one.
            # Otherwise 100 individually capped outputs could accumulate 25 GiB.
            (directory / ("input-" + str(index) + ".bin")).unlink(missing_ok=True)
            (directory / ("expected-" + str(index) + ".bin")).unlink(missing_ok=True)
            with self.state_lock:
                self.batch["results"].append({"index": index, "name": case["name"], **result})
                self.batch["completed"] = len(self.batch["results"])
                self.batch["currentIndex"] = None
            if result["verdict"] == "CANCELLED":
                break
        return self.batch_result()


class JudgeServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, token, compiler="g++"):
        self.token = token
        self.runner = Runner(compiler)
        super().__init__(address, JudgeHandler)


class JudgeHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    # Unbuffered reads let select poll cancellation without losing buffered body bytes.
    rbufsize = 0

    def log_message(self, *_args):
        # Never log request URLs, headers, source, or the Bearer token.
        pass

    def _origin(self):
        return self.headers.get("Origin")

    def _guard(self, authenticate=True):
        port = self.server.server_address[1]
        hosts = self.headers.get_all("Host", [])
        if len(hosts) != 1 or hosts[0] not in ("127.0.0.1:" + str(port), "localhost:" + str(port)):
            raise APIError(403, "Invalid Host.")
        origins = self.headers.get_all("Origin", [])
        if len(origins) > 1 or (origins and origins[0] not in ALLOWED_ORIGINS):
            raise APIError(403, "Origin is not allowed.")
        if authenticate:
            values = self.headers.get_all("Authorization", [])
            wanted = "Bearer " + self.server.token
            if len(values) != 1 or not hmac.compare_digest(values[0].encode("utf-8"), wanted.encode("utf-8")):
                raise APIError(401, "Bearer authorization is required.")

    def _json(self, status, body):
        data = json.dumps(body, ensure_ascii=True, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        origin = self._origin()
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.end_headers()
        self.close_connection = True
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _handle(self, method):
        try:
            self._guard(authenticate=method != "OPTIONS")
            if method == "OPTIONS":
                if self._origin() not in ALLOWED_ORIGINS:
                    raise APIError(403, "An allowed Origin is required for preflight.")
                self._json(200, {})
            elif method == "GET" and self.path == "/status":
                self._json(200, self.server.runner.status())
            elif method == "POST" and self.path == "/cancel":
                self._content_length(allow_missing=True, maximum=0)
                self.server.runner.request_cancel()
                self._json(200, {"message": "Cancellation requested."})
            elif method == "POST" and self.path in ("/run", "/batch"):
                self._run(batch=self.path == "/batch")
            else:
                raise APIError(404, "Unknown endpoint.")
        except APIError as error:
            self._json(error.status, {"message": str(error)})
        except (TimeoutError, socket.timeout):
            self._json(408, {"message": "Request body timed out."})
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True
        except Exception:
            self._json(500, {"message": "Local runner error."})

    def handle_expect_100(self):
        try:
            self._guard()
            if self.path not in ("/run", "/batch"):
                raise APIError(400, "Unexpected request body.")
            self._content_length(maximum=MAX_BATCH_REQUEST if self.path == "/batch" else MAX_REQUEST)
        except APIError as error:
            self._json(error.status, {"message": str(error)})
            return False
        self.send_response_only(100)
        self.end_headers()
        return True

    def do_OPTIONS(self):
        self._handle("OPTIONS")

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")

    def _content_length(self, allow_missing=False, maximum=MAX_REQUEST):
        if self.headers.get_all("Transfer-Encoding", []):
            raise APIError(400, "Transfer-Encoding is not supported.")
        values = self.headers.get_all("Content-Length", [])
        if not values and allow_missing:
            return 0
        if not values:
            raise APIError(411, "Content-Length is required.")
        if len(values) != 1 or re.fullmatch(r"[0-9]+", values[0]) is None or len(values[0]) > 12:
            raise APIError(400, "Invalid Content-Length.")
        length = int(values[0])
        if length > maximum:
            raise APIError(413, "Request body is too large.")
        return length

    def _read(self, size, deadline):
        _check_cancel(self.server.runner.cancel)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise APIError(408, "Upload deadline exceeded.")
        idle_deadline = time.monotonic() + min(BODY_TIMEOUT, remaining)
        while True:
            _check_cancel(self.server.runner.cancel)
            remaining = idle_deadline - time.monotonic()
            if remaining <= 0:
                raise APIError(408, "Request body timed out.")
            ready, _, _ = select.select([self.connection], [], [], min(0.1, remaining))
            if ready:
                break
        data = self.rfile.read(size)
        _check_cancel(self.server.runner.cancel)
        if not data:
            raise APIError(400, "Request body ended early.")
        return data

    def _read_exact(self, size, deadline):
        result = bytearray()
        while len(result) < size:
            result.extend(self._read(size - len(result), deadline))
        return bytes(result)

    def _copy(self, path, size, deadline):
        with open(path, "wb") as destination:
            while size:
                chunk = self._read(min(size, CHUNK_SIZE), deadline)
                destination.write(chunk)
                size -= len(chunk)

    def _run(self, batch=False):
        length = self._content_length(maximum=MAX_BATCH_REQUEST if batch else MAX_REQUEST)
        if length < 4:
            raise APIError(400, "Body must begin with a four-byte metadata length.")
        runner = self.server.runner
        if not runner.begin():
            raise APIError(409, "Runner is busy.")
        try:
            deadline = time.monotonic() + UPLOAD_TIMEOUT
            with tempfile.TemporaryDirectory(prefix="yuandian-runner-") as directory:
                metadata_size = struct.unpack(">I", self._read_exact(4, deadline))[0]
                if metadata_size > MAX_METADATA:
                    raise APIError(413, "Metadata exceeds 2 MiB.")
                if metadata_size > length - 4:
                    raise APIError(400, "Metadata length exceeds request length.")
                try:
                    metadata = json.loads(self._read_exact(metadata_size, deadline).decode("utf-8"))
                except (ValueError, UnicodeError, RecursionError):
                    raise APIError(400, "Metadata must be valid UTF-8 JSON.") from None
                if batch:
                    validate_batch_metadata(metadata)
                    cases = metadata["cases"]
                    raw_size = sum(case["inputSize"] + case["expectedSize"] for case in cases)
                else:
                    validate_metadata(metadata)
                    cases = [metadata]
                    raw_size = metadata["inputSize"] + metadata["expectedSize"]
                if length != 4 + metadata_size + raw_size:
                    raise APIError(400, "Content-Length does not match metadata sizes.")
                if batch:
                    runner.begin_batch(len(cases))
                for index, case in enumerate(cases, 1):
                    suffix = "-" + str(index) if batch else ""
                    self._copy(Path(directory) / ("input" + suffix + ".bin"), case["inputSize"], deadline)
                    self._copy(Path(directory) / ("expected" + suffix + ".bin"), case["expectedSize"], deadline)
                _check_cancel(runner.cancel)
                self.connection.settimeout(BODY_TIMEOUT)
                stopped = threading.Event()

                def watch_disconnect():
                    while not stopped.wait(0.1):
                        try:
                            ready, _, _ = select.select([self.connection], [], [], 0)
                            if ready and not self.connection.recv(1, socket.MSG_PEEK):
                                runner.request_cancel()
                                return
                        except OSError:
                            runner.request_cancel()
                            return

                watcher = threading.Thread(target=watch_disconnect, daemon=True)
                watcher.start()
                try:
                    result = runner.execute_batch(metadata, directory) if batch else runner.execute(metadata, directory)
                finally:
                    stopped.set()
                    watcher.join()
        except Cancelled:
            cancelled = runner.result("CANCELLED", message="Upload cancelled.")
            if batch:
                if runner.batch is None:
                    runner.begin_batch(0)  # Cancelled before metadata identified the cases.
                result = runner.batch_result(cancelled)
            else:
                result = cancelled
        finally:
            runner.finish()
        self._json(200, result)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Trusted C++ only: local execution with your user permissions, NOT a sandbox.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--compiler", default="g++")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("--port must be from 1 to 65535")
    token = secrets.token_urlsafe(32)
    url = SITE + "/tools/judge/#" + urllib.parse.urlencode({"port": args.port, "token": token})
    try:
        server = JudgeServer(("127.0.0.1", args.port), token, args.compiler)
    except OSError as error:
        parser.exit(1, "Cannot bind local runner: " + str(error) + os.linesep)
    print("WARNING: Only run trusted code. Programs run on your computer with your user permissions; this is NOT a security sandbox.", flush=True)
    print("Runtime limits measure local wall-clock time, not OJ execution time.", flush=True)
    print("Open this private link (keep its token secret):", flush=True)
    print(url, flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever(poll_interval=0.1)
    except KeyboardInterrupt:
        pass
    finally:
        server.runner.request_cancel()
        # Wait briefly for active workers to kill descendants and remove their temp directories.
        if server.runner.lock.acquire(timeout=BODY_TIMEOUT + 5):
            server.runner.lock.release()
        server.server_close()


if __name__ == "__main__":
    main()
