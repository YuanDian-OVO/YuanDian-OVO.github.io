#!/usr/bin/env python3
"""Standalone local OI stress bridge; Python 3 standard library only.

Only execute trusted code: this is NOT a sandbox. All programs run with your
user permissions. Sources compile once; rounds stream bounded files to disk.
The startup bearer token belongs in the browser URL fragment, never a query.
"""
import argparse
import contextlib
import copy
import ctypes
import hmac
import http.server
import json
import os
from pathlib import Path
import re
import secrets
import select
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time
import urllib.parse
import webbrowser

VERSION = 1
DEFAULT_PORT = 27124
SITE = "https://yuandian-ovo.ccwu.cc"
ALLOWED_ORIGINS = frozenset((SITE, "http://127.0.0.1:5180", "http://localhost:5180",
                             "http://localhost:4321", "http://127.0.0.1:4321"))
MAX_REQUEST = 4 * 1024 * 1024
MAX_SOURCE = 1024 * 1024
SUPPORTED_STANDARDS = ("c++11", "c++14", "c++17", "c++20", "c++23")
MAX_STDOUT = 64 * 1024 * 1024
MAX_STDERR = 2 * 1024 * 1024
MAX_DIAGNOSTICS = 16 * 1024
CHUNK_SIZE = 64 * 1024
BODY_TIMEOUT = 30
COMPILE_TIMEOUT = 30
POLL_INTERVAL = 0.01
ARTIFACT_NAMES = ("input.txt", "expected.txt", "actual.txt")
_ASCII_PARTS = re.compile(rb"[^ \t\r\n\v\f]+|[ \t\r\n\v\f]+")
_ASCII_SPACE = b" \t\r\n\v\f"


class APIError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


class Cancelled(Exception):
    pass


def validate_metadata(value):
    if not isinstance(value, dict):
        raise APIError(400, "Body must be a JSON object.")
    required = ("generator", "reference", "candidate", "standard", "mode", "rounds", "seed", "timeLimit")
    if any(key not in value for key in required):
        raise APIError(400, "Missing required stress field.")
    for stage in ("generator", "reference", "candidate"):
        if not isinstance(value[stage], str):
            raise APIError(400, stage + " must be a string.")
        try:
            source = value[stage].encode("utf-8")
        except UnicodeError:
            raise APIError(400, stage + " must contain valid Unicode.") from None
        if len(source) > MAX_SOURCE:
            raise APIError(413, stage + " source exceeds 1 MiB.")
    if value["standard"] not in SUPPORTED_STANDARDS:
        raise APIError(400, "Unsupported C++ standard.")
    if value["mode"] not in ("tokens", "exact"):
        raise APIError(400, "mode must be tokens or exact.")
    if type(value["rounds"]) is not int or not 1 <= value["rounds"] <= 10000:
        raise APIError(400, "rounds must be an integer from 1 to 10000.")
    seed = value["seed"]
    if not isinstance(seed, str) or not re.fullmatch(r"[0-9]{1,10}", seed) or int(seed) > 4294967295:
        raise APIError(400, "seed must be a decimal uint32 string from 0 to 4294967295.")
    limit = value["timeLimit"]
    if type(limit) not in (int, float) or not 1 <= limit <= 60:
        raise APIError(400, "timeLimit must be a finite number from 1 to 60 seconds.")
    return value


# Streaming comparison and process-tree handling are copied from yuandian-runner.py.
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
        limits.BasicLimitInformation.LimitFlags = 0x2000
        if job and kernel.SetInformationJobObject(job, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
            if kernel.AssignProcessToJobObject(job, wintypes.HANDLE(int(self.process._handle))):
                self.job, self.kernel = job, kernel
                return
        if job:
            kernel.CloseHandle(job)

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
                        handle = self.kernel.OpenProcess(0x100000, False, pid)
                        if handle:
                            handles.append(handle)
                try:
                    if not self.kernel.TerminateJobObject(self.job, 1):
                        raise ctypes.WinError(ctypes.get_last_error())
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


class StressRunner:
    def __init__(self, compiler="g++"):
        self.compiler = compiler
        self.lock = threading.Lock()
        self.state_lock = threading.Lock()
        self.cancel = threading.Event()
        self.busy = False
        self.phase = "idle"
        self.progress = None
        self.directory = None

    def begin(self):
        if not self.lock.acquire(blocking=False):
            return False
        with self.state_lock:
            self.cancel.clear()
            self.busy, self.phase = True, "uploading"
        return True

    def finish(self):
        with self.state_lock:
            self.busy, self.phase = False, "idle"
        self.lock.release()

    def request_cancel(self):
        with self.state_lock:
            if self.busy:
                self.cancel.set()

    def status(self):
        with self.state_lock:
            value = {"version": VERSION, "tool": "stress", "busy": self.busy, "phase": self.phase}
            if self.progress is not None:
                value["progress"] = copy.deepcopy(self.progress)
            return value

    def set_phase(self, phase):
        with self.state_lock:
            self.phase = phase

    def cleanup(self):
        """Called only while holding the operation lock (or after workers stop)."""
        if self.directory is not None:
            shutil.rmtree(self.directory)
            self.directory = None

    def artifacts(self):
        if self.directory is None:
            return []
        return [{"name": name, "bytes": (self.directory / name).stat().st_size}
                for name in ARTIFACT_NAMES if (self.directory / name).is_file()]

    @staticmethod
    def diagnostics(path):
        if not Path(path).is_file():
            return ""
        with open(path, "rb") as stream:
            return stream.read(MAX_DIAGNOSTICS).decode("utf-8", "replace").encode("utf-8")[:MAX_DIAGNOSTICS].decode("utf-8", "ignore")

    def monitor(self, command, directory, stdin, stdout_path, stderr_path, timeout):
        """Drain child pipes into capped files; memory and on-disk output are bounded.

        Killing the entire tree before joining readers releases inherited handles
        even when a parent exits before its descendants on Windows.
        """
        _check_cancel(self.cancel)
        exceeded = threading.Event()
        failures = []
        with open(stdout_path, "wb") as output, open(stderr_path, "wb") as errors:
            started = time.monotonic()
            tree = ProcessTree(command, cwd=str(directory), stdin=stdin,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE)

            def drain(pipe, destination, maximum):
                size = 0
                try:
                    while True:
                        chunk = pipe.read(CHUNK_SIZE)
                        if not chunk:
                            break
                        accepted = min(len(chunk), maximum - size)
                        if accepted:
                            destination.write(chunk[:accepted])
                            size += accepted
                        if accepted < len(chunk):
                            exceeded.set()
                            break
                except OSError as error:
                    failures.append(error)
                finally:
                    pipe.close()

            readers = [threading.Thread(target=drain, args=(tree.process.stdout, output, MAX_STDOUT)),
                       threading.Thread(target=drain, args=(tree.process.stderr, errors, MAX_STDERR))]
            for reader in readers:
                reader.start()
            reason = None
            try:
                while True:
                    if self.cancel.is_set():
                        reason = "CANCELLED"
                    elif exceeded.is_set():
                        reason = "OLE"
                    elif tree.process.poll() is not None:
                        break
                    elif time.monotonic() - started >= timeout:
                        reason = "TLE"
                    if reason:
                        break
                    self.cancel.wait(POLL_INTERVAL)
            finally:
                try:
                    tree.close()
                finally:
                    for reader in readers:
                        reader.join()
            if self.cancel.is_set():
                reason = "CANCELLED"
            elif reason is None and exceeded.is_set():
                reason = "OLE"
            if failures:
                raise failures[0]
            return reason, tree.process.returncode, (time.monotonic() - started) * 1000

    def execute(self, metadata):
        """Caller owns lock; metadata has already passed validation."""
        started = time.monotonic()
        self.cleanup()  # Invalid requests never invalidate retained artifacts.
        self.directory = Path(tempfile.mkdtemp(prefix="yuandian-stress-"))
        with self.state_lock:
            self.progress = {"completed": 0, "round": None, "seed": None}
        completed, current_round, seed, stage, last = 0, None, None, None, None

        def result(verdict, message, diagnostics="", difference=None):
            value = {"verdict": verdict, "completed": completed, "round": current_round, "seed": seed,
                     "stage": stage, "message": message, "elapsedMs": (time.monotonic() - started) * 1000,
                     "diagnostics": diagnostics, "artifacts": self.artifacts()}
            if last is not None:
                value["last"] = copy.deepcopy(last)
            if difference is not None:
                value["difference"] = difference
            return value

        try:
            executables = {}
            for stage in ("generator", "reference", "candidate"):
                _check_cancel(self.cancel)
                self.set_phase("compiling")
                directory = self.directory / ("compile-" + stage)
                directory.mkdir()
                (directory / "main.cpp").write_bytes(metadata[stage].encode("utf-8"))
                executable = directory / ("program.exe" if os.name == "nt" else "program")
                errors = directory / "compiler.err"
                reason, code, _ = self.monitor(
                    [self.compiler, "-std=" + metadata["standard"], "-O2", "main.cpp", "-o", str(executable)],
                    directory, subprocess.DEVNULL, directory / "compiler.out", errors, COMPILE_TIMEOUT)
                diagnostic = self.diagnostics(errors)
                if reason == "CANCELLED":
                    return result("CANCELLED", "Compilation cancelled.", diagnostic)
                if reason or code != 0:
                    return result("CE", "Compilation timed out (30 seconds)." if reason == "TLE"
                                  else "Compilation failed.", diagnostic)
                executables[stage] = executable
            for index in range(metadata["rounds"]):
                # Cancellation and admission share the state lock.
                with self.state_lock:
                    _check_cancel(self.cancel)
                    current_round, seed = index + 1, str((int(metadata["seed"]) + index) % 4294967296)
                    self.progress.update({"round": current_round, "seed": seed})
                for name in ARTIFACT_NAMES:
                    (self.directory / name).unlink(missing_ok=True)
                timings = {"round": current_round, "seed": seed}
                for stage, filename, phase in (("generator", "input.txt", "generating"),
                                                ("reference", "expected.txt", "reference"),
                                                ("candidate", "actual.txt", "candidate")):
                    _check_cancel(self.cancel)
                    self.set_phase(phase)
                    # Each program starts in its own empty working directory.
                    with tempfile.TemporaryDirectory(prefix=stage + "-", dir=self.directory) as working:
                        errors = Path(working) / "stderr.bin"
                        command = [str(executables[stage])]
                        if stage == "generator":
                            command.append(seed)
                            input_context = contextlib.nullcontext(subprocess.DEVNULL)
                        else:
                            input_context = open(self.directory / "input.txt", "rb")
                        with input_context as source:
                            reason, code, elapsed = self.monitor(command, working, source,
                                self.directory / filename, errors, metadata["timeLimit"])
                        timings[stage + "Ms"] = elapsed
                        diagnostic = self.diagnostics(errors)
                        if reason:
                            messages = {"CANCELLED": "Execution cancelled.", "OLE": "Output limit exceeded.",
                                        "TLE": "Wall-clock time limit exceeded."}
                            return result(reason, messages[reason], diagnostic)
                        if code != 0:
                            return result("RE", "Program exited with code " + str(code) + ".", diagnostic)
                stage = "compare"
                self.set_phase("comparing")
                with open(self.directory / "expected.txt", "rb") as expected, \
                        open(self.directory / "actual.txt", "rb") as actual:
                    difference = compare_streams(expected, actual, metadata["mode"], self.cancel)
                _check_cancel(self.cancel)
                if difference is not None:
                    return result("WA", "Output differs.", difference=difference)
                completed += 1
                last = timings
                with self.state_lock:
                    self.progress.update({"completed": completed, "last": copy.deepcopy(last)})
            stage = None
            for name in ARTIFACT_NAMES:
                (self.directory / name).unlink(missing_ok=True)
            return result("PASS", "All rounds matched.")
        except Cancelled:
            return result("CANCELLED", "Stress test cancelled.")
        except FileNotFoundError:
            return result("ERROR", "Compiler or execution file not found. Install G++ or use --compiler with its full path.")
        except OSError as error:
            return result("ERROR", "Local stress execution failed: " + type(error).__name__ + ".")
        finally:
            # Keep only public artifact files, never sources, executables or cwd contents.
            for entry in self.directory.iterdir():
                if entry.name not in ARTIFACT_NAMES:
                    if entry.is_dir() and not entry.is_symlink():
                        shutil.rmtree(entry)
                    else:
                        entry.unlink()


class StressServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, token, compiler="g++"):
        self.token = token
        self.runner = StressRunner(compiler)
        super().__init__(address, StressHandler)

    def server_close(self):
        self.runner.request_cancel()
        # Wait for descendants and inherited Windows handles before removing files.
        with self.runner.lock:
            self.runner.cleanup()
        super().server_close()


class StressHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    rbufsize = 0

    def log_message(self, *_args):
        pass  # Never log URLs, source or bearer tokens.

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

    def _headers(self, status, content_type, length):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        origin = self._origin()
        if origin in ALLOWED_ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Expose-Headers", "Content-Disposition")
        self.close_connection = True

    def _json(self, status, body):
        data = json.dumps(body, ensure_ascii=True, allow_nan=False).encode("utf-8")
        try:
            self._headers(status, "application/json; charset=utf-8", len(data))
            self.end_headers()
            self.wfile.write(data)
            return True
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            return False

    def _handle(self, method):
        try:
            self._guard(authenticate=method != "OPTIONS")
            if method == "OPTIONS":
                if self._origin() not in ALLOWED_ORIGINS:
                    raise APIError(403, "An allowed Origin is required for preflight.")
                self._json(200, {})
            elif method == "GET" and self.path == "/status":
                self._json(200, self.server.runner.status())
            elif method == "GET" and urllib.parse.urlsplit(self.path).path == "/artifact":
                self._artifact()
            elif method == "POST" and self.path == "/cancel":
                self._content_length(allow_missing=True, maximum=0)
                self.server.runner.request_cancel()
                self._json(200, {"message": "Cancellation requested."})
            elif method == "POST" and self.path == "/stress":
                self._stress()
            else:
                raise APIError(404, "Unknown endpoint.")
        except APIError as error:
            self._json(error.status, {"message": str(error)})
        except (TimeoutError, socket.timeout):
            self._json(408, {"message": "Request body timed out."})
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True
        except Exception:
            self._json(500, {"message": "Local stress server error."})

    def handle_expect_100(self):
        try:
            self._guard()
            if self.path != "/stress":
                raise APIError(400, "Unexpected request body.")
            self._content_length()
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

    def _read_body(self, size):
        deadline = time.monotonic() + BODY_TIMEOUT
        result = bytearray()
        while len(result) < size:
            _check_cancel(self.server.runner.cancel)
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise APIError(408, "Request body timed out.")
            ready, _, _ = select.select([self.connection], [], [], min(0.1, remaining))
            if ready:
                chunk = self.rfile.read(min(CHUNK_SIZE, size - len(result)))
                if not chunk:
                    raise APIError(400, "Request body ended early.")
                result.extend(chunk)
        return result

    def _artifact(self):
        parsed = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
        if parsed.fragment or set(query) != {"name"} or len(query["name"]) != 1 or query["name"][0] not in ARTIFACT_NAMES:
            raise APIError(400, "Invalid artifact name.")
        runner = self.server.runner
        # Downloads and run admission share the same lock, so deletion cannot race a download.
        if not runner.lock.acquire(blocking=False):
            raise APIError(409, "Stress tester is busy.")
        try:
            name = query["name"][0]
            path = runner.directory / name if runner.directory is not None else None
            if path is None or not path.is_file() or path.is_symlink():
                raise APIError(404, "Artifact is not available.")
            with open(path, "rb") as source:
                self.connection.settimeout(BODY_TIMEOUT)
                self._headers(200, "application/octet-stream", os.fstat(source.fileno()).st_size)
                self.send_header("Content-Disposition", 'attachment; filename="' + name + '"')
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                while True:
                    chunk = source.read(CHUNK_SIZE)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
        finally:
            runner.lock.release()

    def _stress(self):
        length = self._content_length()
        runner = self.server.runner
        if not runner.begin():
            raise APIError(409, "Stress tester is busy.")
        disconnected = threading.Event()
        stopped = threading.Event()
        watcher = None

        def watch_disconnect():
            while not stopped.wait(0.05):
                try:
                    ready, _, _ = select.select([self.connection], [], [], 0)
                    if ready and not self.connection.recv(1, socket.MSG_PEEK):
                        disconnected.set()
                        runner.request_cancel()
                        return
                except OSError:
                    disconnected.set()
                    runner.request_cancel()
                    return
        try:
            try:
                metadata = json.loads(self._read_body(length).decode("utf-8"))
            except (ValueError, UnicodeError, RecursionError):
                raise APIError(400, "Body must be valid UTF-8 JSON.") from None
            validate_metadata(metadata)
            self.connection.settimeout(BODY_TIMEOUT)
            watcher = threading.Thread(target=watch_disconnect, daemon=True)
            watcher.start()
            result = runner.execute(metadata)
            stopped.set()
            watcher.join()
            watcher = None
            # Detect a disconnect that occurred between execute returning and watcher stopping.
            ready, _, _ = select.select([self.connection], [], [], 0)
            if ready and not self.connection.recv(1, socket.MSG_PEEK):
                disconnected.set()
            if disconnected.is_set():
                runner.cleanup()
        except Cancelled:
            result = {"verdict": "CANCELLED", "completed": 0, "round": None, "seed": None,
                      "stage": None, "message": "Upload cancelled.", "elapsedMs": 0,
                      "diagnostics": "", "artifacts": []}
        finally:
            stopped.set()
            if watcher is not None:
                watcher.join()
            try:
                if disconnected.is_set():
                    runner.cleanup()
                elif "result" in locals() and not self._json(200, result):
                    # Also cover a browser closing during the final response write.
                    runner.cleanup()
            finally:
                runner.finish()


def main(argv=None):
    parser = argparse.ArgumentParser(description="Trusted C++ only: local execution with your user permissions, NOT a sandbox.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--compiler", default="g++")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("--port must be from 1 to 65535")
    token = secrets.token_urlsafe(32)
    url = SITE + "/tools/stress/#" + urllib.parse.urlencode({"port": args.port, "token": token})
    try:
        server = StressServer(("127.0.0.1", args.port), token, args.compiler)
    except OSError as error:
        parser.exit(1, "Cannot bind local stress tester: " + str(error) + os.linesep)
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
        server.server_close()


if __name__ == "__main__":
    main()
