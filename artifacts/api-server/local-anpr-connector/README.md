# ParkOS ANPR Connector

Standalone Windows 10+ x64 application for receiving native plate events from compatible cameras, holding them for operator review, and creating an entry session in Local Core only after an operator accepts the event. The current installer starts it with a Scheduled Task at user logon; it is not a native Windows Service.

## Deliberate boundaries

- Camera-native ANPR event is the source of truth. This version does not decode RTSP video and does not include an OCR/AI model.
- `/health` reports `recognitionEngine: "not_installed"` until a separately tested engine is installed. Do not treat the Connector as a recognition engine.
- Events are persisted in SQLite and are idempotent by camera-provided UUID.
- Entry events stay `needs_review`; only an operator can accept them. Acceptance requires vehicle type and operator name, then calls Local Core on loopback.
- Exit events are never auto-closed. The operator can mark them as checked or rejected; the cashier completes payment and exit in Local Core.
- Images, RTSP credentials, and remote image URLs are not accepted or stored.

The target workstation is Intel Core i5-class or equivalent with 8 GB RAM as a provisional planning profile. The installer warns about lower CPU/RAM; it does not certify ANPR performance. See `../WINDOWS-DEPLOYMENT-DESIGN.md` for the planned Dahua/Hikvision RTSP fallback and separate local engine.

## CPU-only RTSP engine prototype

The repository now contains `engine/engine.py`, a real FastALPR + ONNX Runtime CPU worker. It reads one configured RTSP stream, samples frames, runs plate detection/OCR, suppresses repeat reads briefly, and submits valid candidates to this Connector for operator review. It does not open barriers or create Local Core sessions.

This is source code, not a packaged Windows engine. For a development test on a trusted station:

1. Install Python 3.12+ and the CPU dependencies from `engine/requirements.txt`.
2. Set `PARKOS_ANPR_RTSP_URL`, `PARKOS_ANPR_CAMERA_ID`, `PARKOS_ANPR_LANE_KEY`, and `PARKOS_ANPR_DIRECTION` in the engine process only. Protect the RTSP URL; do not store it in a plain config file, a persistent environment variable, shell history, or a scheduled-task command.
3. Start the Connector on loopback, then run `python engine\engine.py`.
4. Check `http://127.0.0.1:18766/health` and the Connector UI. The health state is `ready` only while the CPU model and RTSP stream work.

The upstream model library may download its model files the first time it is initialized. Use a trusted network for this setup step; verify asset licenses and hashes before making a release package. The default global OCR model has not been measured on Vietnamese Dahua/Hikvision images, and RTSP credentials, image quality, CPU load, false-read rate, and Windows startup are not yet certified. The current Windows Connector installer does not install or start this Python engine.

## Run from source

Requires Node.js 24 LTS. On a development PC:

```powershell
$env:PARKOS_ANPR_CAMERA_TOKEN = "set-a-long-random-token"
$env:PARKOS_ANPR_BIND_HOST = "127.0.0.1"
node .\local-anpr-connector\server.mjs
```

Open `http://127.0.0.1:18765/`. The token is required for event APIs when set and is held only in the browser tab's session storage by the review page.

For a camera on another machine, bind only to the station's private LAN address, configure the same token in the camera, and restrict the firewall to that camera/subnet. Never expose port 18765 to the public Internet. Camera event contract:

```json
{
  "eventId": "b7e642c2-e7ef-4c05-b547-89d3b6a2c415",
  "cameraId": "gate-in-01",
  "plateNumber": "51A-123.45",
  "laneKey": "ENTRY-01",
  "direction": "entry",
  "confidence": 0.97,
  "occurredAt": "2026-10-22T00:00:00.000Z"
}
```

Send this JSON to `POST /api/camera-events` with `x-camera-token`. Vendor-specific adapters still need certification against each camera's actual event format. A successful HTTP request does not certify a lane or prove recognition quality.

For the packaged executable, open an elevated PowerShell in the package folder and run `.\scripts\install-windows.ps1`. The installer registers a logon task, starts the connector, waits for its health check, and creates Start Menu/Desktop shortcuts. To accept events from a camera on the LAN, first store a token with `.\scripts\set-camera-token.ps1`, then run the installer with the station's private IPv4 address, for example `.\scripts\install-windows.ps1 -BindHost 192.168.1.20`. Do not save the token in a config file, command-line argument, or shared system environment variable. Uninstall with `.\scripts\uninstall-windows.ps1`; event history and credentials under ProgramData are retained.

## Windows executable

From the workspace root, run:

```powershell
pnpm --filter @workspace/api-server run package:win:anpr-connector
```

The generated standalone package is written to `generated-artifacts/parking-software/win-x64/ANPRConnector/`. It includes the executable, launcher scripts, and this README. It keeps data in `%ProgramData%\ParkOS\AnprConnector`; Node.js is not required on the target PC.

## Test

```sh
pnpm --filter @workspace/api-server run test:anpr-connector
```
