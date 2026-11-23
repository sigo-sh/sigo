# Herdbeat 双 viewer 协议实测

2026-11-23，macOS，hc 0.1.21，本地 Unix socket，协议 generation 1。**第二个 active viewer 接入后，旧 viewer 仍可输入，也能单独改变 PTY 尺寸。** Herdbeat 若承诺“接管后只有当前设备能操作”，这版 core 的 active attach 无法提供该保证。需要在能约束所有输入与 resize 路径的一层仲裁接管权。

## 实测轨迹

A、B 分别建立独立的 framed socket 和 attach channel，连到同一测试终端。表中尺寸均为列×行，按键为程序从 raw stdin 累计收到的 ASCII 字节。探针通过独立只读 socket 回报 PID、按键和内核返回的 PTY 尺寸。首轮测试会话为 `hb-4f9lriko`，程序 PID 为 `45756`。

| 操作 | PTY 尺寸 | 累计按键 | viewer 画面 / 协议观测 |
|---|---|---|---|
| A active 接入，输入 A | 96×30 | A | A 收到程序更新 |
| B 以 observe 接入，声明 40×12，随后发送 DATA X 和 RESIZE 47×13 | 96×30 | A | B 协商成功，首个流帧是实际尺寸 96×30，随后收到含 A 的画面。探针连续采样 0.4 秒，X 未进入 stdin |
| A 调整为 98×31，再输入 B | 98×31 | AB | B 依次收到 RESIZE 98×31、含 A 的重绘、含 AB 的后续输出 |
| B 断开 observe，以普通 active 重新接入 | 72×22 | AB | B 收到含 AB 的首屏，A 保持连接 |
| 旧 A 输入 C | 98×31 | ABC | B 看见 C，尺寸随 A 切回 |
| B 输入 D | 72×22 | ABCD | A 看见 D，尺寸随 B 切回 |
| 旧 A 只发 RESIZE 107×34 | 107×34 | ABCD | 无需先输入即可改动 PTY |
| A 关闭传输，B 仍在线 | 72×22 | ABCD | 程序尺寸回到 B |
| A 离线期间 B 输入 E，A 用新连接以 52×16、`resumed: true` 接入 | 72×22 | ABCDE | A 从首屏读到离线期间的 E。随后 0.4 秒内尺寸与累计按键稳定 |
| 重连的 A 输入 F | 52×16 | ABCDEF | B 看见 F。探针 PID 与起点相同，A 至 F 各收到一次 |

## 复跑

第二个独立测试会话 `hb-ujsyx89_`（PID `46259`）复现了表中每一步的尺寸与输入，两轮均输出 PASS 并停止各自的测试 core。

从仓库根目录运行，依赖 Python 3 标准库和 PATH 中的 hc。

```sh
python3 docs/prototypes/dual-viewer/replay.py
```

脚本每次新建随机 HC_SESSION、临时 HOME、XDG 各目录及显式 HC_SOCKET。它只在该 core 上启动探针，退出时关闭 viewer、结束探针并停止测试 core。stdout 逐步打印程序回报的行列数、PID 和十六进制输入，全部断言通过后输出 PASS。脚本不发送主会话通知。

## 证据边界

- Observe 测到了 core 收到 DATA 和 RESIZE 后的终端效果，也测到了协商开启时首屏与重绘的帧顺序。画面断言匹配程序写出的 ASCII 标记，未做 VT 全屏逐格比对。
- 双 active 测的是两条同时存活连接上有明确先后顺序的操作。没有测同一瞬间的竞争排序、FOCUS、其他输入 API 或不同版本的行为。
- 重连测的是单条本地传输中断后重新 attach，期间 core、探针和 B 都存活。此次每个按键只发送一次。断线边界上结果未知的按键能否去重，仍无实验证据；客户端不能据此自动重放。
- viewer 是直接使用真实协议的测试客户端。本次未经过远程 relay、桌面或手机 UI，也未验证输入法、旋转或读屏体验。
