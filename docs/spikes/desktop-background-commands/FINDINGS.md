# 桌面节点后台命令 × H2 沙箱：K3 实测（SIGLA-2256）

规格 `docs/bot/desktop-node.md` §5.4.1 / §12（K3），ADR-0277 §1–§4。2026-11-11，macOS 26.2，Apple Silicon，本仓 `apps/desktop/native/build/` 的原生件（未签名开发构建；公证包下的启动器 / Seatbelt 行为见 SIGLA-2254 / 2255 的 S1 / S12 / C2）。

## 被测物

- `apps/desktop/src/sandbox/backgroundCommands.ts`（后台命令存储）+ 真 `sigla-sandbox-spawn` / `sigla-procs` + 真 `sandbox-exec -p <H2 profile>` + `/bin/zsh -lc`。
- profile 与 main 同一个函数生成（`sandboxProfileInput` → `desktopSandboxProfile`），userData 指向一份临时目录（日志目录就在里面，H2 拒读写）。
- 驱动：`k3-spike.mts`（`cd apps/desktop && ../../node_modules/.bin/tsx ../../docs/spikes/desktop-background-commands/k3-spike.mts <out> <minutes>`）。命令依次跑：自查日志目录 → `claude -p`（修一个失败单测）→ `codex exec` → `pi --version` → 每 30 s 心跳直到满时长。驱动每 15 s 用游标读一次增量输出。

## 结论

| 项 | 结果 |
|---|---|
| 登录态 | ✅ `claude -p`（Claude Code 2.1.322）在 H2 沙箱里直接登录（Keychain 已按 ADR-0277 §9 放开），修好 bug、回 `FIXED`。`codex`（0.166.0）凭据在文件里，同样可用。`pi` 1.4.0 可执行 |
| 非交互 | ✅ `claude -p … --permission-mode acceptEdits --allowedTools …`、`codex exec …` 全程无 stdin（`/dev/null`），不挂起 |
| 🔴 Codex 自己的沙箱 | ❌ `codex exec --sandbox workspace-write`（缺省）在 H2 里起不来：它自己要再套一层 Seatbelt，macOS 不允许已在沙箱里的进程再 `sandbox_init`，每条 shell 都回 `Operation not permitted`，回答「couldn't access the workspace」。✅ `--sandbox danger-full-access` 正常（外层 H2 仍在，只挡 Sigla 自己）。**已改包描述**：提示写成 `codex exec --sandbox danger-full-access "…"` 并说明原因 |
| 输出增量 | ✅ 30 min 41 s 共 122 次游标读，每次只回新增部分，`nextCursor` 单调，最后一次读到 `== done` |
| 日志目录隔离 | ✅ 命令里 `ls <userData>/executor/background` → `Operation not permitted`：沙箱里的命令（含 coding agent）读不到自己与别的后台命令的日志 / meta |
| 跑满 30 min | ✅ `exited 0`，`elapsedSec = 1841` |
| 退出回收 | ✅（`backgroundCommands.darwin.test.ts`，同一套原生件）：模拟执行器崩溃——main 兜底整组 SIGKILL 后，`setsid` 逃出组的进程还活着；新实例 `recover()` 按标记文件找到并 SIGKILL，补记 `killed / app_quit` 待补交 |
| 睡眠恢复 | ⏳ 未测：不能在共享工作机上让系统睡眠。实现上 6 h 上限改按墙钟比对（Node 定时器走单调时钟，合盖期间不走），`powerSaveBlocker('prevent-app-suspension')` 只防空闲睡眠 |

## 余项

- 公证包上复测 K3（本次是开发构建的原生件；启动器 / profile 与公证包同源，S1 / S12 已在公证包上过）。
- 合盖睡眠后命令继续、醒来补算 6 h 上限：须真机手测。
