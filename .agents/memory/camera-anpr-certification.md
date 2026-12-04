---
name: Camera ANPR certification
description: Rules for distinguishing verified camera recognition from video transport and configured-but-unverified equipment.
---

An ANPR lane is ready only after a real camera responds with metadata that matches the registered vendor, model, and serial, and a plate event is received from that camera. RTSP video connectivity is not ANPR recognition evidence.

**Why:** The user explicitly required a real camera/model and a real plate event before recording a lane as active, while keeping RTSP transport separate from recognition.

**How to apply:** Preserve separate video and recognition states. Never certify sample inventory, manual plate entry, an RTSP-only stream, or metadata that does not match the configured physical device.

ParkOS ANPR should use a hybrid architecture: native camera recognition is primary, with a local AI engine as fallback.

**Why:** The user selected hybrid recognition so the station can support multiple camera vendors while retaining a local fallback path.

**How to apply:** Keep camera-native events and local-engine output as distinct sources. Treat the local engine as unavailable until its health contract and real model/runtime are installed and verified; do not synthesize recognition events.

The first local-engine profile is CPU-only with no GPU requirement. FastALPR plus ONNX Runtime CPU is a candidate, not a certified Vietnam model.

**Why:** On 26 October 2026, the user chose a generic CPU-only baseline while explicitly accepting that performance and compatibility remain uncertified.

**How to apply:** Keep CPU-only as the initial deployment target; do not claim Vietnamese plate accuracy or production readiness until measured against real camera images on the target Windows PC.

The target deployment must support Windows 10 or newer on i5-class x86-64 workstations, with Dahua and Hikvision cameras supported through RTSP as the common fallback path.

**Why:** The user specified these as the required platform and camera brands on 26 October 2026.

**How to apply:** Treat RTSP compatibility as transport only; certify native event adapters separately against the exact camera model and firmware.
