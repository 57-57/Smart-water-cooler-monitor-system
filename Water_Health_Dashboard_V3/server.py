"""Open Water Health Dashboard V3 with a local Wokwi telemetry receiver."""
import argparse
from collections import deque
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import math
import secrets
import sys
import threading
import time
from urllib.parse import urlsplit, parse_qs
import webbrowser

ROOT = Path(__file__).resolve().parent / "dashboard"
BUILD = "local-link-v3"
DEFAULT_PORT = 8765
BRIDGE = "water-health-local-v1"


def valid_frame(d):
    def number(x):
        try:
            return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)
        except OverflowError:
            return False
    vector = lambda x: isinstance(x, list) and len(x) == 4
    binary = lambda x: isinstance(x, (int, bool)) and x in (0, 1)
    if not isinstance(d, dict) or type(d.get("version")) is not int or d["version"] != 1:
        return False
    if not isinstance(d.get("session"), str) or not 0 < len(d["session"]) <= 64:
        return False
    if type(d.get("seq")) is not int or not 0 <= d["seq"] <= 9007199254740991:
        return False
    if not number(d.get("uptime_ms")) or d["uptime_ms"] < 0:
        return False
    if d.get("state") not in ("NORMAL", "MONITORING", "ATTENTION", "RECOVERING", "SENSOR_ERROR"):
        return False
    if not vector(d.get("values")) or not all(x is None or number(x) for x in d["values"]):
        return False
    for key in ("out", "confirmed"):
        if not vector(d.get(key)) or not all(binary(x) for x in d[key]):
            return False
    if not vector(d.get("elapsed_ms")) or not all(number(x) and x >= 0 for x in d["elapsed_ms"]):
        return False
    if not all(binary(d.get(k)) for k in ("attention", "microbiological")):
        return False
    if not number(d.get("recovery_ms")) or d["recovery_ms"] < 0:
        return False
    if type(d.get("ack_count")) is not int or not 0 <= d["ack_count"] <= 9007199254740991:
        return False
    if type(d.get("health_index")) is not int or not 0 <= d["health_index"] <= 100:
        return False
    if "baseline" not in d:
        return False
    if d.get("baseline") is not None and (not vector(d["baseline"]) or not all(number(x) for x in d["baseline"])):
        return False
    limits = d.get("limits")
    if not isinstance(limits, dict):
        return False
    if not all(vector(limits.get(k)) and all(number(x) for x in limits[k]) for k in ("lower", "upper")):
        return False
    if not all(a <= b for a, b in zip(limits["lower"], limits["upper"])):
        return False
    return all(number(limits.get(k)) and limits[k] > 0 for k in ("confirm_ms", "recovery_ms"))


class TelemetryStore:
    def __init__(self):
        self.token = secrets.token_hex(16)
        self.lock = threading.Lock()
        self.frames = deque(maxlen=3600)
        self.revision = 0
        self.session = None
        self.sequence = -1
        self.retired = deque(maxlen=100)

    def add(self, frame):
        with self.lock:
            if frame["session"] in self.retired:
                return False
            if frame["session"] != self.session:
                if self.session:
                    self.retired.append(self.session)
                self.session, self.sequence = frame["session"], -1
            if frame["seq"] <= self.sequence:
                return False
            self.sequence = frame["seq"]
            self.revision += 1
            self.frames.append((self.revision, time.monotonic(), frame))
            return True

    def read(self, after):
        with self.lock:
            now = time.monotonic()
            age = int((now - self.frames[-1][1]) * 1000) if self.frames else None
            if after is None or after > self.revision:
                rows = list(self.frames)[-1:]
            else:
                rows = [x for x in self.frames if x[0] > after]
            # Old/repeated samples cannot appear as newly received live readings.
            frames = [frame for _, received, frame in rows if now - received < 8]
            return {"bridge": BRIDGE, "revision": self.revision, "age_ms": age, "frames": frames}


class DashboardHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Water-Health-Build", BUILD)
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404, "Dashboard page not found")
        return None

    def json_response(self, status, data):
        body = json.dumps(data, separators=(",", ":"), allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/api/bridge-info":
            self.json_response(200, {"bridge": BRIDGE, "build": BUILD, "token": self.server.telemetry.token})
        elif url.path == "/api/telemetry":
            try:
                raw = parse_qs(url.query).get("after", [None])[0]
                after = int(raw) if raw is not None else None
                if after is not None and after < 0:
                    raise ValueError("Invalid cursor")
            except ValueError:
                self.json_response(400, {"error": "Invalid telemetry cursor"})
                return
            self.json_response(200, self.server.telemetry.read(after))
        else:
            super().do_GET()

    def do_POST(self):
        if urlsplit(self.path).path != "/api/telemetry":
            self.json_response(404, {"error": "Unknown receiver"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 8192:
                raise ValueError("Invalid packet size")
            self.connection.settimeout(3)
            def reject_constant(value):
                raise ValueError("Non-finite value")
            payload = json.loads(self.rfile.read(length), parse_constant=reject_constant)
        except (ValueError, OSError):
            self.json_response(400, {"error": "Invalid telemetry packet"})
            return
        if not isinstance(payload, dict) or not isinstance(payload.get("token"), str) or not secrets.compare_digest(payload["token"], self.server.telemetry.token):
            self.json_response(403, {"error": "Receiver changed; rediscover the local link"})
            return
        frame = payload.get("frame")
        if not valid_frame(frame):
            self.json_response(400, {"error": "Incomplete ESP32 telemetry; use the supplied sketch.ino"})
            return
        accepted = self.server.telemetry.add(frame)
        self.json_response(200, {"ok": True, "accepted": accepted, "session": frame["session"], "seq": frame["seq"]})

    def log_message(self, format, *args):
        # Keep the console readable while retaining HTTP error diagnostics.
        if len(args) > 1 and str(args[1]).startswith(("4", "5")):
            super().log_message(format, *args)


def make_server(port):
    if not (ROOT / "index.html").is_file():
        raise FileNotFoundError("Dashboard files are missing. Extract the complete ZIP first.")
    if BUILD not in (ROOT / "index.html").read_text(encoding="utf-8") or not (ROOT / "local-client.js").is_file():
        raise FileNotFoundError("This folder does not contain Dashboard V3. Extract the complete revised ZIP into a new folder.")
    handler = partial(DashboardHandler, directory=str(ROOT))
    server = ThreadingHTTPServer(("127.0.0.1", port), handler)
    server.telemetry = TelemetryStore()
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=None)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    if args.port is not None and not 1 <= args.port <= 65535:
        parser.error("The port must be between 1 and 65535.")
    server = None
    last_error = None
    ports = [args.port] if args.port is not None else range(DEFAULT_PORT, DEFAULT_PORT + 11)
    for port in ports:
        try:
            server = make_server(port)
            break
        except FileNotFoundError as error:
            last_error = error
            break
        except OSError as error:
            last_error = error
    if server is None:
        print("Could not start the dashboard:", last_error)
        print("Try another port in 8765-8775: py -3 server.py --port 8770")
        return 1
    url = "http://localhost:" + str(server.server_port) + "/index.html?build=" + BUILD
    print("\nWATER HEALTH DASHBOARD V3 - LOCAL WOKWI LINK")
    print("Open:", url)
    print("The page must show: Dashboard overview / V3 - LOCAL LINK.")
    print("Files:", ROOT)
    print("Keep this window open while presenting.")
    print("Use the updated sketch.ino and Tampermonkey script 1.2.0.")
    print("Keep Wokwi running and its Serial Monitor open. The dashboard connects automatically.")
    print("Local mode receives actual ESP32 serial telemetry without a public MQTT broker.")
    print("Wokwi itself still needs internet.")
    print("Use this address, rather than the earlier localhost:8000 page.")
    print("Press Ctrl+C here to stop.\n", flush=True)
    if not args.no_browser:
        try:
            webbrowser.open(url, new=2)
        except webbrowser.Error:
            print("Open the address above manually in your browser.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nDashboard stopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
