# macOS 单窗口 Space 切换基准

这项可选验收为本次启动的隔离 Electron 窗口采样。先按仓库验收约定取得设备锁，使用测试构建以及已安装的真实 hc。在工作树根目录执行下列命令。

```sh
pnpm build:test
mkdir -p .scratch/ticket/SIGO-215
xcrun swiftc -O -parse-as-library tooling/bench/space-switch/capture.swift -o .scratch/ticket/SIGO-215/capture
.scratch/ticket/SIGO-215/capture --preflight
SIGO_TEST_HC="$(command -v hc)" SIGO_TEST_DESKTOP=1 \
  SIGO_TEST_WINDOW_CAPTURE="$PWD/.scratch/ticket/SIGO-215/capture" \
  SIGO_EVIDENCE_DIR="$PWD/.scratch/ticket/SIGO-215" \
  pnpm test:e2e --project desktop --workers=1 tooling/tests/space-switch-window.spec.ts
```

预检只查询现有屏幕录制权限。显式采集时，测试把新进程 PID 和该 BrowserWindow 的原生窗口号一起交给 helper。ScreenCaptureKit 使用单窗口过滤器。整窗按每逻辑点一个像素输出，包含 Sigo 侧栏、标签、标题和全部四块终端。实验全程使用同一个隔离 core、窗口与显示配置。每个目标先访问一次，再连续切换两轮，每轮 20 次。

| 证据                       | 读法                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| environment.json           | Electron 进程与窗口号、显示器、刷新率、窗口和内容几何、浏览器版本、DPR、CPU 与起始负载                            |
| actions.json               | 精确 page target 的 CDP Enter、发送前和 keydown 确认后的主进程时间、受信 click 与协调器阶段                       |
| window.ndjson、frame-*.png | WindowServer 的 displayTime 和回调时刻、所有收到的状态、程序因编码队列满而主动丢弃的帧、单窗 PNG                  |
| clock.json                 | 测前、测后各七个往返的原始时间。取各自最短往返的偏移区间，包住两端以估算时钟误差                                  |
| frames.json、samples.json  | 由同一采集器生成的两份模板逐区判定，记录完整旧帧、完整目标帧、混合、回退、无目标帧与采样异常                      |
| summary.json               | 两轮有效样本从 CDP 发送到首个完整目标窗口帧的保守上界，p50、p95、最大值。冷切单列最后观测到的旧帧及首个完整目标帧 |

interactiveFromSend 和 liveFromSend 通过页面时钟的往返区间换算，和窗口首帧共用 CDP Enter 发送起点。interactive 和 live 另存受信 click 起算值，便于复核前序实测。静态 PTY 内容不能独立证明实时追新的像素变化，另用 space-switch-hot.spec.ts 的真实新字节场景回放。窗口流只在内容改变时产出完整帧，因此最大采样间隔同时包含静止时间，系统内部丢帧数未知。SCK 的窗口合成时间、CDP 合成输入、物理面板 scanout 和系统 HID 各有不同起点。该基准提供前两项观测。Herdr 的同类输入对照需要另行核对系统权限与应用隔离。

只在设置了 SIGO_TEST_WINDOW_CAPTURE 时执行性能断言。热切完整帧 p95 超过 50 ms，或冷、热切出现漏采、混合、回退、无效样本时，用例保留原始样本并失败。
