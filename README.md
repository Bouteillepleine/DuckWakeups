# Duck Wakeups

**English** | [简体中文](README_zh.md)

[![Build](https://github.com/Bouteillepleine/DuckWakeups/actions/workflows/build.yml/badge.svg)](https://github.com/Bouteillepleine/DuckWakeups/actions/workflows/build.yml)

KernelSU / Magisk module that shows what keeps your phone awake. Open its WebUI to switch monitors on.

| | |
|---|---|
| **Sleep** | Deep sleep %, CPU wakeups per process and per wake source |
| **Response** | How long calls between apps and system services wait |
| **Frozen** | Calls sent to apps while they are frozen in the background |

GKI 5.10, 5.15, 6.1, 6.6, 6.12 and 6.18. Updates arrive in your root manager. Apps can see the monitors while they run, so turn them off when you are done.

If Duck Wakeups works well on your phone, a ⭐ star on this repo helps other people find it. Telling a friend helps too. Thank you!

## Build

```
./build.sh && ./pack.sh
```

Needs podman. Tags `vX.Y` publish a release.
