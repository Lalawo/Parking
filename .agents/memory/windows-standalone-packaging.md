---
name: Windows standalone packaging
description: Cross-building Node applications for Windows from the Linux workspace and the limits of that verification.
---

Use `@yao-pkg/pkg` with a Node 24 Windows x64 target to produce standalone PE executables from this Linux workspace. Non-code files such as web UI assets must be declared in the package's `pkg.assets` config; `--assets` is not a supported CLI flag.

**Why:** The project needs installable software for Windows 10/11 while development runs in Linux. A successful cross-build confirms the file is a Windows executable, not that it starts or behaves correctly on a Windows station.

**How to apply:** Keep binary outputs in ignored `generated-artifacts/`; verify PE architecture and source tests here, then require a real Windows runtime/install check before treating a release as certified. Do not claim the executable is signed unless a signing step was actually run.
