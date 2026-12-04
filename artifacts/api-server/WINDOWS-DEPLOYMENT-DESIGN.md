# ParkOS Windows deployment design

## Target workstation

- Windows 10 64-bit or newer, including Windows 11.
- Intel Core i5 or higher, or an equivalent x86-64 CPU.
- CPU-only ANPR; a dedicated GPU is not required.
- Provisional planning target: 8 GB RAM minimum and SSD storage. Measure actual memory, disk use, and throughput before publishing these as certified minimum requirements. Use 16 GB RAM when multiple streams or other heavy workloads share the PC.
- Stable private LAN between the workstation, Cloud, and camera. No service port is exposed to the public Internet.

The i5 class is the user's requested target, not a measured performance guarantee. CPU generation, thermal limits, stream count, frame rate, resolution, and lighting affect ANPR throughput.

## Software components and ownership

| Component | Responsibility | Current state |
| --- | --- | --- |
| ParkOS Local Core | Local parking sessions, operator review of entries, SQLite records, outbox and Cloud sync | Windows x64 standalone executable and installer scripts exist. It binds to loopback by default and does not operate a barrier. |
| ParkOS ANPR Connector | Camera event ingress, idempotent SQLite queue, review UI, and operator-approved handoff to Local Core | Windows x64 standalone executable and installer scripts exist. It does not currently decode video or recognize images. |
| ParkOS Local ANPR Engine | RTSP frame capture, plate detection and OCR on CPU, then submission of candidates to the Connector for review | A Python FastALPR + ONNX CPU source prototype now exists. It is not yet a packaged Windows service; no model or camera acceptance test is certified. |

Existing generated Windows packages are cross-built PE files. They have not been installed or run on a Windows host.

## Camera compatibility

### Dahua and Hikvision common path

Use each camera's configured RTSP main or substream as the common input to the local engine. The administrator must select a stream profile that the device actually exposes and provide the camera's private-LAN address and credentials. RTSP video is transport only; it is not evidence that the camera's own ANPR feature is active.

The local engine performs CPU detection and OCR on sampled frames, suppresses repeated results from adjacent frames, and sends a candidate to the Connector. Every entry remains `needs_review`; recognition does not directly create a Local Core session or open a barrier.

### Native camera events

Where a supported Dahua or Hikvision model can send native plate events, retain that path as the preferred source. Vendor event formats, authentication, firmware behavior, and metadata vary by exact camera model. Add and certify model-specific adapters only after a real device sends an event whose vendor, model, serial, lane, plate, direction, and timestamp match the registered inventory.

Keep native-camera events and local-engine candidates distinct in logs and the review UI. Do not merge them solely because plate text and timestamps appear similar.

## Proposed local ports and data path

- Local Core: `127.0.0.1:8765`.
- Local ANPR Engine: loopback-only health/control endpoint, proposed `127.0.0.1:18766`.
- ANPR Connector: loopback by default on `127.0.0.1:18765`; allow LAN camera ingress only with a protected token and a firewall rule restricted to camera IPs.
- RTSP: camera-to-workstation over the private LAN; credentials are held in Windows-protected storage and never written to logs.
- Engine-to-Connector: loopback request carrying plate candidate, confidence, lane, direction, source, model version, and occurrence time. Image bytes are discarded after inference by default.
- Connector-to-Core: loopback handoff only after an operator accepts the event.

The ports are a proposed deployment contract. The source prototype uses the engine-to-Connector handoff, but the Windows service integration still needs packaging and testing.

## Engine and model choice

Start with the FastALPR + ONNX Runtime CPU source prototype under `local-anpr-connector/engine/`. Its detector and OCR model names are configurable. Do not treat upstream's global or aggregate accuracy claims as Vietnamese field validation. Confirm the selected model's license and test it on real Vietnamese plates before including weights in an installer.

Do not download model files silently during normal operation. The release package must include approved model assets and checksums, or provide an explicit administrator-controlled model installation flow. Engine health must report `not_installed`, `model_missing`, `camera_unavailable`, `degraded`, or `ready`; `ready` requires model integrity, the CPU provider, a working stream, and a local inference smoke test.

## Windows installation and startup

The release installer should install Local Core, the Connector, and the engine as a coordinated version set; preserve each component's data directory on upgrade and uninstall; and report each component's health separately.

Current Local Core and Connector installers register Scheduled Tasks triggered at user logon. This means the software does not start before a user signs in and is not a native Windows Service. Before unattended parking-site use, define a supported startup identity, credential protection for that identity, restart-on-failure behavior, and an upgrade/rollback procedure. Do not switch the tasks to run at boot until DPAPI ownership and credential access are tested under the selected Windows account.

## Verification status

The current verification was performed in the Linux workspace, not on a Windows workstation:

| Check | Result |
| --- | --- |
| Local Core standalone source tests | 15 passed |
| ANPR Connector source tests | 1 passed |
| Windows package generation | Both packages generated as PE32+ x86-64 executables |
| PowerShell installer/uninstaller execution | Not run; this workspace has no Windows host or PowerShell runtime |
| Fresh install, upgrade, uninstall, and reinstall with preserved data | Not verified on Windows |
| Scheduled Task start after sign-in and recovery after reboot | Not verified on Windows |
| Windows `/api/health` and Connector `/health` | Not verified on Windows |
| SQLite persistence, DPAPI credential access, backup/restore | Not verified on Windows |
| Cloud authentication, heartbeat, and accepted-event sync | Not verified against a configured real installation |

Do not treat successful PE generation or Linux source tests as Windows installation acceptance. Before release, run the install/upgrade/reboot/uninstall sequence on a Windows 10/11 x64 i5-class workstation, verify both local health endpoints, create test records and confirm they survive reboot and upgrade, then test backup/restore and Cloud ACK with the actual installation credentials. Record Windows version/build, CPU, RAM, package hashes, health output, task state, and data/log locations. The current packages are unsigned; code signing, native Windows Service behavior, backup/restore, and the ANPR engine's Windows packaging remain separate release dependencies.

Recommended first-run sequence:

1. Install the signed or clearly identified development packages with administrator rights.
2. Start Local Core and complete site, tariff, and Cloud configuration.
3. Start the ANPR Engine, install approved CPU model assets, and configure one camera stream.
4. Start the Connector and configure the protected camera ingress token.
5. Verify health for all three components; test a camera event and an AI candidate independently.
6. Confirm that entry candidates require operator acceptance and that exits/payment remain controlled by Local Core.
7. Confirm database persistence, backup/restore, log rotation, reboot recovery, and Cloud outage recovery.

## Release acceptance

Do not label a site or software package production-ready until:

- All three components install, start, stop, upgrade, uninstall, and recover after reboot on a real Windows 10/11 x64 i5-class workstation.
- Real Dahua and/or Hikvision camera models and firmware are recorded. Each supported path is tested as RTSP local inference or a certified native event adapter.
- An annotated Vietnamese plate set covers day/night, motion blur, glare, angle, occlusion, and both common plate layouts. Report false reads, missed reads, confidence calibration, latency, CPU, memory, and dropped frames.
- Repeated frames do not create duplicate review items; no AI result opens a barrier or creates a session without operator approval.
- Camera passwords, tokens, plate images, and customer data are not leaked to logs, public interfaces, or external inference services.
- Windows installer, backup/restore, signing, firewall, and unattended startup behavior are verified. Linux package creation alone is not Windows runtime acceptance.

## Current limitations

- The existing Local Core and Connector Windows packages build as x64 PE executables but have not been executed on Windows.
- The Connector health endpoint probes the local engine and reports `not_installed` when the Python process is absent.
- The CPU inference source prototype can consume an RTSP stream, but no Dahua or Hikvision model/firmware has been tested. It is not yet started or installed by the Windows package.
- FastALPR may fetch model assets on first use; release setup must make this an explicit, trusted-network step and verify asset licenses and checksums.
- The overall workspace build is not green: API-server TypeScript checking reports errors. The technical dashboard also has a visible `installationId` validation error and must be fixed before a release claim.

## References

- Local Core operating boundaries: `local-core-standalone/README.md`
- Connector event contract and security boundaries: `local-anpr-connector/README.md`
- CPU-first engine flow and health contract: `local-anpr-connector/ANPR-ENGINE-DESIGN.md`
