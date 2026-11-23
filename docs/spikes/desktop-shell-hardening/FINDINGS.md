# 桌面壳加固实测（SIGLA-2243，S3 / K1 前置）

日期：2026-11-10。实现见 `apps/desktop`（`packagedHardening.mjs`、`src/main/shellHardening.ts` 一组）。规格 [`docs/bot/desktop-node.md`](../../bot/desktop-node.md) §1「打包加固」、§12 S3 / K1；ADR-0265 §3–§4、0273 §5、0277 §10。

> **范围**：§1–§3 是本地未签名包（`electron-builder --mac dir`，arm64）的结果；§4 是 **Developer ID 签名 + 公证包**（`package-desktop` skill，universal，`spctl` = `Notarized Developer ID`，`Developer ID Application: zhiyi chen (724DYNL74A)`）上的 S3 / K1 实测。环境：macOS 26.2，Electron 44.7.2。

## 1. fuse 与渲染层进 asar

- `scripts/assert-packaged-hardening.mjs` 读产物：7 个 fuse 与 ADR-0265 §3 表一致；`Contents/Resources/` 下无 `renderer/`；`app.asar` 内有 `/renderer/index.html` 与 `/renderer/content-security-policy.txt`。`Info.plist` 有 `ElectronAsarIntegrity`（`Resources/app.asar`，SHA256）。
- 🔴 **翻 fuse 会改 Electron 二进制，原 ad-hoc 签名随之失效**：未签名本地包启动即被内核 `SIGKILL`（`codesign --verify` 报 `code has no resources but signature indicates they must be present`）。修法：`electronFuses.resetAdHocDarwinSignature: true`。发版包随后由 Developer ID 重签，不受影响。
- 渲染层从 asar 读：正常启动后渲染层导航到 `/en-US/trade/ETH`（userData `shell-state.json` 的 `lastRoute`），并以 `app://sigla` origin 写了 Local Storage / IndexedDB——`stat` / `readFileSync` / `net.fetch(file://…app.asar/renderer/…)` 都能透明读 asar。

## 2. 启动自检

| 启动方式 | 结果 |
|---|---|
| `--remote-debugging-port=9222` | 退出码 1，`security.log` + `security-incidents.json` 记 `debug_launch_rejected` |
| `-remote-debugging-pipe`（单横线，Chromium 也认） | 同上 |
| `--inspect=9229` / `--inspect-brk-node` | 同上 |
| `ELECTRON_RUN_AS_NODE=1` | 同上（detail `env:ELECTRON_RUN_AS_NODE`） |
| `NODE_OPTIONS=--require …` | **不退出、照常启动**。Electron 在 nodeOptions fuse 关闭时先把它从环境里删掉（stderr：`NODE_OPTIONS ignored due to disabled nodeOptions fuse.`），main 的 `process.env` 看不到它；fuse 已使其无效。判据函数仍保留这一项（无副作用） |

- 自检在 ready 前、单实例锁之前，约 200 ms 内退出，不建窗口。`--user-data-dir` 在 ready 前已生效，标记落在指定目录。

## 3. 防换钥（K1 的本地部分）

- 开了 `enableCookieEncryption` 后，**首次启动 Chromium 就会建** `<App> Safe Storage` 条目（不等 agent key）：service `Sigla Testnet Safe Storage`、account `Sigla Testnet Key`，与 `keychainEntry.ts` 一致；`security find-generic-password`（不带 `-w`）读 `cdat` 不弹框。这也是 guard 必须在 ready 前判的原因。
- 启动时只要条目在、还没基线（含全新安装的第二次启动、无 agent key），guard 就以当前条目 `cdat` 立基线（`safe-storage-guard.json` 的 `entryCreatedAt`），不报事故；实测无 key 启动后基线 = 首启建条目时的 `cdat`。
- 启动检查本身出错（`security` 异常等）⇒ 本次锁金库、提示重启（fail closed），不记事故、不复位。存新 key 前先解一条旧密文，解不开即锁（启动检查被跳过时的兜底）。
- 条目被删 / 被换后的行为由单测覆盖（`safeStorageGuard.test.ts`、`agentKeyVault.test.ts`），真 Keychain 上的删 / 种见 §4。

## 4. 公证包实测（S3 / K1，2026-11-10）

产物：`Sigla-Testnet-1.0.0-mac-universal.dmg`。`scripts/assert-packaged-hardening.mjs` 对签名 universal 包通过；entitlements 只有 `allow-jit` / `allow-unsigned-executable-memory`，无 `get-task-allow`。

### S3：SIGLA-2215 §5 绕过表

| 绕过路径 | 结果 |
|---|---|
| `--remote-debugging-port=N` / `--remote-debugging-pipe` | 退出码 1、约 0.2 s（首启约 7.7 s，含 Gatekeeper 首次评估）；端口无监听；记 `debug_launch_rejected` |
| `--inspect=N` / `--inspect-brk` | 同上 |
| 对运行中的 main 发 SIGUSR1 | 无 inspector（9229 无监听）；进程被 SIGUSR1 默认动作终止（nodeCliInspect fuse 关后不再挂处理器）。同用户本来就能 kill，不算新面 |
| `ELECTRON_RUN_AS_NODE=1 … -e "写文件"` | 不进 Node 模式，自检退出，文件未写 |
| `NODE_OPTIONS=--require 注入.js` | 注入未执行（fuse 生效） |
| 改 `app.asar` 一个字节 | 公证包：bundle 封印失效，进程停在 `_dyld_start` 起不来；重签被 macOS App Management 拒（`Operation not permitted`）。未签名包上单独验 Electron 校验：`ASAR Integrity Violation: got a hash mismatch`，退出码 1，JS 未执行 |
| 删 `app.asar`、放散装 `Resources/app/` | 不加载（`onlyLoadAppFromAsar`），注入未执行 |
| 调试器附加 / 读内存 | 无 `get-task-allow` |
| `security find-generic-password -w` 社工面 | 未测（SIGLA-2240 已测弹 login 密码框）；靠「Sigla 永远不会让你输入钥匙串密码」文案 |

- 正常启动：渲染层从 asar 跑起来（`lastRoute` = `/en-US/trade/ETH`）。
- 🟡 **签名包上的 CSP 零违规未直接验**：Playwright `_electron` 靠 `--remote-debugging-port` / `--inspect` 驱动，被自检与 fuse 拒；打包版也不把渲染层 console 打到 stderr。协议处理器与 CSP 头和未打包同一路径，未打包 CSP e2e 6/6 绿。

### K1：防换钥

| 情形 | 结果 |
|---|---|
| 有 key、无基线、条目缺失 | 记 `entry_missing`；`agent-keys.json` 归档为 `agent-keys.tampered-<ts>.json`；Chromium 重建新条目；通知 `agent_key_reset` |
| 有 key、无基线、条目在 | 以当前条目 `cdat` 立基线 |
| 有基线、条目被删 | 记 `entry_missing`、归档、清基线、新条目 |
| 有基线、条目被 `security add-generic-password` 种成同名新条目 | 记 `entry_replaced`、归档；被种条目被删（新条目 `cdat` 晚 1 s，说明 Chromium 读的是自建条目、没读被种的）；**未弹钥匙串密码框** |
| 无 key、无基线、条目缺失（复位后的下一次启动） | 不报事故（按全新安装处理） |

- 待上报队列 `security-incidents.json` 按时间追加，每条 `{ signal: "safe_storage_tampered", detail.reason }`。

## 待测

- K1 后半：AX 写 `AXSecureTextField` 能否放行 Keychain 弹框（要另配 AX 工具，未做）。
- 签名包上 CSP 零违规的直接证据（见 S3 🟡）。
- 触发重新授权后，approveAgent 签名活路径 testnet QA（web 与 desktop 各自）。
