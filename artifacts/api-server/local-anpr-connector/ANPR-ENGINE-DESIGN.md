# ParkOS local ANPR engine — CPU-first design

For the complete Windows 10+ / i5+ deployment contract across Local Core, Connector, and engine, see `../WINDOWS-DEPLOYMENT-DESIGN.md`.

## Scope and current status

This document specifies the missing local image-recognition component. The existing ANPR Connector remains the event receiver, SQLite queue, and operator review UI; it is not itself an OCR engine.

The first deployment profile is CPU-only on Windows x64, with no GPU requirement. FastALPR + ONNX Runtime CPU is a candidate implementation because its documented packages support CPU inference and its OCR model family includes global plate models. This is a candidate, not a certified choice: no representative Vietnamese camera images, target Windows PC, or validated Vietnam-specific accuracy results have been supplied. Do not mark the engine or a lane ready based on this document alone.

## Processing flow

1. **Camera input**
   - Keep camera-native ANPR events as the primary recognition source.
   - The local engine is an optional fallback for a configured RTSP stream.
   - Store stream credentials with Windows DPAPI or the Windows Credential Manager; never write them to logs, SQLite, browser storage, or command-line arguments.
2. **Frame capture**
   - Use a supervised FFmpeg process per configured lane, bound to the station's private network.
   - Sample frames at a configurable low rate; keep frames in memory and discard them after inference by default.
   - Report stream availability independently from recognition readiness.
3. **CPU inference**
   - Run a replaceable license-plate detector followed by a replaceable OCR model through ONNX Runtime CPU.
   - Allow a Vietnam-tuned model and plate-format validator to replace the global baseline without changing the Connector event contract.
   - Return normalized plate text, confidence, bounding box, model/version identifiers, and processing time. A failed or ambiguous result is not an event.
4. **Review**
   - Group repeated detections for the same lane and short time window into one candidate.
   - Send candidates to the existing Connector review queue with a locally generated UUID and source `local_ai`.
   - Keep every entry in `needs_review`; AI never creates a Local Core session or opens a barrier without an operator decision.
   - Keep native-camera events tagged separately so the UI and audit record do not confuse the two sources.

## Health contract

Expose engine states that fail explicitly:

- `not_installed`: engine process or runtime is missing.
- `model_missing`: configured model files are absent or fail integrity checks.
- `camera_unavailable`: model is ready but the configured stream cannot be read.
- `degraded`: stream and inference work, but a health check or processing threshold is failing.
- `ready`: model integrity, CPU provider, lane configuration, and a local inference smoke test all pass.

The Connector must not report `ready` merely because its HTTP server is running. Recognition remains unavailable if a model is missing, the CPU provider cannot load it, or an inference result fails validation.

## Provisional CPU profile

- Windows 10 x64 or newer, Intel Core i5 or equivalent x86-64, CPU-only; no discrete GPU dependency.
- Provisional planning target: 8 GB RAM minimum, with 16 GB recommended for multiple streams. These are not certified minimums until measured on target workstations.
- Plan initially for one stream per station and low-rate frame sampling. Throughput and minimum CPU/RAM remain provisional until measured on the actual PC and camera.
- Do not promise a frames-per-second target or recognition accuracy before testing day/night, motion blur, plate angle, glare, occlusion, and both Vietnamese plate layouts.
- Prefer small ONNX models, bounded queues, one inference worker per configured resource budget, and explicit back-pressure. Dropped frames must be counted and visible in diagnostics.

## Security and data handling

- Bind engine control and health endpoints to loopback. Camera ingress is limited to the private station network with an explicit token and firewall rule.
- Do not expose RTSP credentials or image bytes in logs or error responses.
- Do not retain plate images by default. If a future evidence-retention option is added, it needs an explicit retention policy, access control, and storage review.
- No external inference API or runtime model download is allowed in normal operation. Package approved model assets with their licenses and checksums, or require an administrator to install them locally.

## Windows packaging and release gate

Package the engine as a separate, versioned local component alongside the Connector; do not silently fold an unverified Python/ONNX runtime into the current Node executable. The Windows installer should:

- install a pinned CPU runtime and approved model assets;
- register an auto-start task or service with an explicit account and recovery policy;
- configure the loopback port, camera lanes, and protected credentials;
- expose install, model, stream, and inference health separately;
- support upgrade, rollback, uninstall, and data-preserving backup/restore.

Before production, test on a real Windows 10/11 x64 station with real target cameras. The acceptance set must include annotated Vietnamese plates from each lane and operating condition. Report precision/recall, false reads, missed reads, latency, and CPU/RAM use; retain operator review until the site owner approves measured results.

## Candidate references

- FastALPR CPU/ONNX usage: <https://ankandrew.github.io/fast-alpr/latest/>
- FastALPR OCR model zoo: <https://ankandrew.github.io/fast-plate-ocr/latest/inference/model_zoo/>
- FastALPR source license: MIT, <https://github.com/ankandrew/fast-alpr/blob/master/LICENSE>
- Fast-plate-ocr source license: MIT, <https://github.com/ankandrew/fast-plate-ocr/blob/master/LICENSE>
- Open-image-models source license: MIT, <https://github.com/ankandrew/open-image-models/blob/main/LICENSE>

Source-code licenses do not by themselves establish the license or suitability of every downloaded model asset. Verify each model's terms and performance before packaging it.
