"""CPU-only RTSP ANPR worker. Camera credentials are supplied only in the process environment."""
from __future__ import annotations

import json
import os
import re
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

import cv2
from fast_alpr import ALPR


BIND_HOST = "127.0.0.1"
HEALTH_PORT = int(os.getenv("PARKOS_ANPR_ENGINE_PORT", "18766"))
RTSP_URL = os.getenv("PARKOS_ANPR_RTSP_URL", "").strip()
CAMERA_ID = os.getenv("PARKOS_ANPR_CAMERA_ID", "").strip()
LANE_KEY = os.getenv("PARKOS_ANPR_LANE_KEY", "").strip()
DIRECTION = os.getenv("PARKOS_ANPR_DIRECTION", "entry").strip()
CONNECTOR_URL = os.getenv("PARKOS_ANPR_CONNECTOR_URL", "http://127.0.0.1:18765").rstrip("/")
CAMERA_TOKEN = os.getenv("PARKOS_ANPR_CAMERA_TOKEN", "")
SAMPLE_SECONDS = max(0.25, min(float(os.getenv("PARKOS_ANPR_SAMPLE_SECONDS", "0.75")), 5.0))
MIN_CONFIDENCE = max(0.0, min(float(os.getenv("PARKOS_ANPR_MIN_CONFIDENCE", "0.65")), 1.0))
DEDUP_SECONDS = max(2.0, min(float(os.getenv("PARKOS_ANPR_DEDUP_SECONDS", "8")), 60.0))

if not 1024 <= HEALTH_PORT <= 65535:
    raise ValueError("PARKOS_ANPR_ENGINE_PORT must be between 1024 and 65535")
if DIRECTION not in {"entry", "exit"}:
    raise ValueError("PARKOS_ANPR_DIRECTION must be entry or exit")
connector = urlparse(CONNECTOR_URL)
if connector.scheme != "http" or connector.hostname not in {"127.0.0.1", "localhost", "::1"}:
    raise ValueError("PARKOS_ANPR_CONNECTOR_URL must use HTTP loopback")
if RTSP_URL and urlparse(RTSP_URL).scheme not in {"rtsp", "rtsps"}:
    raise ValueError("PARKOS_ANPR_RTSP_URL must use RTSP or RTSPS")

status_lock = threading.Lock()
engine_status = {
    "state": "starting",
    "detail": "Loading CPU recognition models",
    "cameraId": CAMERA_ID or None,
    "laneKey": LANE_KEY or None,
    "lastFrameAt": None,
    "lastInferenceAt": None,
    "lastError": None,
}
recent_plates: dict[str, float] = {}


def update_status(**values: object) -> None:
    with status_lock:
        engine_status.update(values)


def health_payload() -> dict[str, object]:
    with status_lock:
        body = dict(engine_status)
    body.update({
        "service": "parkos-local-anpr-engine",
        "ready": body["state"] == "ready",
        "recognitionEngine": body["state"],
        "runtime": "onnx-cpu",
        "version": "0.1.0",
    })
    return body


def mark_inference_ready(captured_at: str) -> None:
    update_status(
        state="ready",
        detail="CPU inference succeeded; RTSP stream connected",
        lastInferenceAt=captured_at,
        lastError=None,
    )


def send_candidate(plate: str, confidence: float, occurred_at: str) -> None:
    payload = {
        "eventId": str(uuid4()),
        "cameraId": CAMERA_ID,
        "plateNumber": plate,
        "laneKey": LANE_KEY,
        "direction": DIRECTION,
        "confidence": confidence,
        "occurredAt": occurred_at,
        "source": "local_ai",
    }
    headers = {"content-type": "application/json"}
    if CAMERA_TOKEN:
        headers["x-camera-token"] = CAMERA_TOKEN
    request = Request(
        f"{CONNECTOR_URL}/api/camera-events",
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urlopen(request, timeout=4) as response:
        if response.status not in (200, 201):
            raise RuntimeError(f"Connector rejected the candidate with HTTP {response.status}")


def ocr_confidence(value: object) -> float:
    if isinstance(value, list):
        scores = [float(score) for score in value if isinstance(score, (int, float))]
        return min(scores) if scores else 0.0
    return float(value) if isinstance(value, (int, float)) else 0.0


class HealthHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path != "/health":
            self.send_error(404)
            return
        body = health_payload()
        encoded = json.dumps(body).encode("utf-8")
        self.send_response(200)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def log_message(self, _format: str, *_args: object) -> None:
        return


def run_stream(alpr: ALPR) -> None:
    if not RTSP_URL or not CAMERA_ID or not LANE_KEY:
        update_status(state="camera_unavailable", detail="Configure RTSP URL, camera ID, and lane key", lastError=None)
        while True:
            time.sleep(60)

    while True:
        capture = cv2.VideoCapture(RTSP_URL, cv2.CAP_FFMPEG)
        capture.set(cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 5000)
        capture.set(cv2.CAP_PROP_READ_TIMEOUT_MSEC, 5000)
        if not capture.isOpened():
            capture.release()
            update_status(state="camera_unavailable", detail="Could not open the configured RTSP stream", lastError="RTSP open failed")
            time.sleep(3)
            continue

        update_status(
            state="degraded",
            detail="RTSP stream connected; waiting for the first successful CPU inference",
            lastError=None,
        )
        last_inference = 0.0
        try:
            while True:
                ok, frame = capture.read()
                if not ok or frame is None:
                    update_status(state="degraded", detail="RTSP stream stopped returning frames", lastError="Frame read failed")
                    break

                now = time.monotonic()
                update_status(lastFrameAt=datetime.now(timezone.utc).isoformat())
                if now - last_inference < SAMPLE_SECONDS:
                    continue
                last_inference = now
                captured_at = datetime.now(timezone.utc).isoformat()
                try:
                    results = alpr.predict(frame)
                    mark_inference_ready(captured_at)
                    for result in results:
                        if result.ocr is None:
                            continue
                        plate = re.sub(r"[^A-Z0-9]", "", result.ocr.text.upper())
                        confidence = min(float(result.detection.confidence), ocr_confidence(result.ocr.confidence))
                        if not re.fullmatch(r"[0-9A-Z]{4,12}", plate) or confidence < MIN_CONFIDENCE:
                            continue
                        dedupe_key = f"{LANE_KEY}:{plate}"
                        previous = recent_plates.get(dedupe_key, 0.0)
                        if now - previous < DEDUP_SECONDS:
                            continue
                        recent_plates[dedupe_key] = now
                        try:
                            send_candidate(plate, confidence, captured_at)
                        except (URLError, TimeoutError, RuntimeError):
                            update_status(state="degraded", detail="Recognition works but Connector handoff failed", lastError="Connector handoff failed")
                    for key, seen_at in list(recent_plates.items()):
                        if now - seen_at > DEDUP_SECONDS * 3:
                            recent_plates.pop(key, None)
                except Exception:
                    update_status(state="degraded", detail="Inference failed for a camera frame", lastError="CPU inference failed")
        finally:
            capture.release()
        update_status(state="camera_unavailable", detail="Waiting to reconnect to RTSP stream", lastError="RTSP disconnected")
        time.sleep(2)


def main() -> None:
    # Default models are downloaded by the upstream library on first initialization.
    # Run initial setup on a trusted network, then keep its model cache local.
    server = ThreadingHTTPServer((BIND_HOST, HEALTH_PORT), HealthHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        alpr = ALPR(
            detector_model=os.getenv("PARKOS_ANPR_DETECTOR_MODEL", "yolo-v9-t-384-license-plate-end2end"),
            detector_providers=["CPUExecutionProvider"],
            ocr_model=os.getenv("PARKOS_ANPR_OCR_MODEL", "cct-xs-v2-global-model"),
            ocr_device="cpu",
            ocr_providers=["CPUExecutionProvider"],
        )
    except Exception as error:
        update_status(state="model_missing", detail="Could not load CPU models", lastError=str(error)[:240])
        while True:
            time.sleep(60)
    run_stream(alpr)


if __name__ == "__main__":
    main()
