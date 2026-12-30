# Duck Wakeups

[English](README.md) | **简体中文**

[![Build](https://github.com/Bouteillepleine/DuckWakeups/actions/workflows/build.yml/badge.svg)](https://github.com/Bouteillepleine/DuckWakeups/actions/workflows/build.yml)

一个 KernelSU / Magisk 模块，告诉你是什么让手机无法休眠。打开模块的 WebUI 即可开启监测。

| | |
|---|---|
| **睡眠** | 深度睡眠占比，按进程和唤醒来源统计的 CPU 唤醒 |
| **响应** | 应用与系统服务之间的调用要等待多久 |
| **冻结** | 应用在后台冻结期间收到的调用 |

支持 GKI 5.10、5.15、6.1、6.6、6.12 和 6.18。更新会直接推送到 Root 管理器。监测运行时可被应用发现，用完请关闭。

如果 Duck Wakeups 在你的手机上运行良好，欢迎给本仓库点个 ⭐ Star，让更多人能找到它。推荐给朋友也很有帮助。谢谢！

## 构建

```
./build.sh && ./pack.sh
```

需要 podman。推送 `vX.Y` 标签即发布新版本。
