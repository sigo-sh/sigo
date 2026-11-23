# apps/desktop — Electron 桌面壳

## 定位

Electron main + preload，加载 `apps/web` 的 `build:desktop` 产物。**零 UI 代码**：页面、业务、平台适配器全在 `apps/web`（`VITE_SIGLA_SHELL=desktop` 构建目标）；这里只放窗口、协议、安全、菜单、打包、桌面节点。
全部决策见 [ADR-0210](../../docs/adr/0210-desktop-shell-v1-electron-web-build-target.md)；桌面节点规格见 [`docs/bot/desktop-node.md`](../../docs/bot/desktop-node.md)。

## 目录结构

各目录的职责与不变量写在该目录的 `AGENTS.md`，改哪里读哪份。

| 目录 | 装什么 | 细节 |
|---|---|---|
| `src/main/` | 窗口、`app://sigla/` 协议与 CSP、导航与权限、菜单、agent 私钥金库、壳自身防线、系统通知、深链、自动更新 | [`src/main/AGENTS.md`](./src/main/AGENTS.md) |
| `src/main/hardened-confirm/` | 加固确认窗：放宽类交互的唯一收尾点（ADR-0275） | [`AGENTS.md`](./src/main/hardened-confirm/AGENTS.md) |
| `src/main/desktop-node/` | 桌面节点 main 侧：本机权威、执行器起停、relay 安装、审计日志、托盘 | [`AGENTS.md`](./src/main/desktop-node/AGENTS.md) |
| `src/executor/` | 执行器（utilityProcess）：协议帧核心、DO 连接、动作复验 | [`AGENTS.md`](./src/executor/AGENTS.md) |
| `src/sandbox/` | 沙箱启动器（唯一能起子进程的模块）、文件三件、命令与后台命令 | [`AGENTS.md`](./src/sandbox/AGENTS.md) |
| `native/` | 原生件：Keychain addon、relay、沙箱启动器、Swift helper、确认窗 addon | [`AGENTS.md`](./native/AGENTS.md) |
| `extension/` | Sigla Chrome 扩展（MV3）：浏览器四件、快照、act | [`AGENTS.md`](./extension/AGENTS.md) |
| `src/preload/index.ts` | 只经 `contextBridge` 暴露 `@sigla/desktop-bridge` 的 `DesktopBridge` | — |
| `e2e/` | 壳装配冒烟（启动、交易页渲染、深链、CSP 零违规）；业务旅程归 `apps/web/e2e` | [`AGENTS.md`](./e2e/AGENTS.md) |

## 边界

- `contextIsolation: true` / `nodeIntegration: false` / `sandbox: true` 不许松。preload 是 sandbox 单文件 CJS，不暴露 `ipcRenderer` 本身。
- 加 bridge 能力 = `packages/desktop-bridge` 加类型 → preload 实现（`satisfies DesktopBridge`）→ main 侧 handler。`apps/web` 只经桌面适配器调用，组合根以下不探测 `window.siglaDesktop`。
- 不加载远程 URL、不用 `file://`。`SIGLA_DESKTOP_RENDERER_URL` 只在未打包时生效。
- 打包产物翻 7 个 fuse（`packagedHardening.mjs` 的 `PACKAGED_FUSES`，electron-builder `electronFuses`），CI 用 `scripts/assert-packaged-hardening.mjs` 读产物断言（PR：`desktop.yml` 出未签名目录包；发版：`desktop-release.yml` 断言签名包）。e2e 起的未打包 Electron 不受 fuse 影响。
- **review 清单**：放宽类交互（允许一次 / 打开信任 / 添加审批手机）只许走 `hardenedConfirm`；**禁用 `dialog.showMessageBox` / `NSAlert` / 渲染层按钮 / 托盘菜单项直接完成放宽**——它们能被 AXPress 与合成事件触发（ADR-0275 §1）。收紧类（拒绝 / 关信任 / 停止）任何来源都可。改 `addon.mm` 必须在 Developer ID 公证包上重跑 S14（`docs/spikes/desktop-hardened-confirm/`）。
- 依赖全记 devDependencies：main / preload 由 electron-vite 全量内联，安装包零 node_modules（electron-builder 也要求 `electron` 只在 devDependencies）。

## 命令

```bash
pnpm -F web build:desktop        # 先出渲染产物 → apps/web/dist-desktop
pnpm -F desktop dev              # electron-vite dev，经 app://sigla 加载上面的产物
pnpm -F desktop dev:hmr          # HMR：自起桌面目标（VITE_SIGLA_SHELL=desktop）的 web dev 于 7101，再起 Electron 连它
SIGLA_DESKTOP_DEV_DEEP_LINKS=1 pnpm -F desktop dev   # 开发期收深链（系统级登记，会顶掉本机已装的同网络 App；验完重装或重开安装包恢复）
pnpm -F desktop package          # 本地未签名包 → apps/desktop/dist（macOS universal dmg + zip）；包内 feed 指向线上 R2
pnpm -F desktop test             # main 纯逻辑 + 执行器（接缝 C）+ 扩展单测；先 node native/build.mjs 才跑真 Seatbelt 子集
SIGLA_REQUIRE_DARWIN_SANDBOX=1 pnpm -F desktop exec vitest run src/sandbox   # darwin-only：真 sandbox-exec + helper（缺件即失败）
pnpm -F desktop build:extension && pnpm -F desktop e2e:extension   # 扩展冒烟：真 Chromium 载 unpacked 扩展（extension/dist）
pnpm -F desktop build && pnpm -F desktop e2e   # Playwright _electron 装配冒烟（先出上面的渲染产物；连真 HL testnet 只读）
```

`NETWORK` 决定 App 身份（testnet → 「Sigla Testnet」/ `pro.sigla.desktop.testnet`，唯一定义在 `appIdentity.mjs`，打包配置与 main 构建共用），必须与出渲染产物时一致。Electron 二进制不走 postinstall（web 的 CI 安装不受影响）：首次 `e2e` 由 Playwright 按需下载；🔴 `dev` 不会，二进制缺失时报 `Error: Electron uninstall`，先手动下一次：`node node_modules/electron/install.js`（在仓库根跑，`electron` 提升在根 `node_modules`）。

## 发版（`.github/workflows/desktop-release.yml`，ADR-0210 §7）

只手动触发（Actions → Desktop release → Run workflow，推送不自动发版——Free 档 macOS 分钟按 10 倍扣）；选 `develop` → Sigla Testnet App，`main` → Sigla App（另需 `DESKTOP_RELEASE_MAINNET_ENABLED=true`，等 SIGLA-1722）。渲染层构建一次 → macOS（universal，Developer ID + notarize）/ Windows（x64，Azure Trusted Signing）打包并在 runner 上验签（`spctl` / Authenticode）→ 两平台都成功才上传 R2：安装包先、`latest*.yml` 清单最后。

- **分发**：R2 bucket `sigla-desktop-releases`，自定义域 `download.sigla.pro`，路径 `desktop/<network>/`（= `appIdentity.mjs` 的 `updateFeedUrl`，两网 App 两条渠道）。另有固定下载名 `<Product>-mac-universal.dmg` / `<Product>-win-x64.exe` 指向最新版。
- **版本号** = `package.json` 的 major.minor + 「workflow 运行序号 × 10 + 重跑次数」（重跑也换号，免得同名安装包撞长缓存），CI 经 `SIGLA_DESKTOP_VERSION` 注入；🔴 不许带预发布后缀（electron-updater 会改走 beta 渠道）。
- **签名开关** `SIGLA_DESKTOP_SIGN=1`（`releaseConfig.mjs`）：缺本平台任一凭据即抛错——electron-builder 自己只 warn 后照出未签名包。本地不设 = 未签名。
- **开关与凭据**：repo variable `DESKTOP_RELEASE_ENABLED=true` 才跑；secrets 在 environment `desktop-release`：`MAC_CSC_LINK`（Developer ID Application .p12 的 base64）/ `MAC_CSC_KEY_PASSWORD` / `APPLE_API_KEY_P8`（.p8 内容）/ `APPLE_API_KEY_ID` / `APPLE_API_ISSUER` / `AZURE_TENANT_ID` / `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`；variables：`AZURE_TRUSTED_SIGNING_{ENDPOINT,ACCOUNT,CERTIFICATE_PROFILE,PUBLISHER_NAME}` / `R2_ACCOUNT_ID`。
- **Sentry**（ADR-0317，SIG-58）：main 经 `@sigla/observability/electron`（`src/main/sentry.ts`，ready 前初始化），渲染层走 web 的 `/browser` 路径；DSN = 构建期 `SIGLA_PUBLIC_SENTRY_DSN`（`sigla-desktop` 项目，两侧共用；CI 取 variable `SENTRY_DESKTOP_DSN`），缺失 = 不初始化。有 `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` 才出 / 传 map（传完删，`files` 另排 `*.map`）。
- 🔴 macOS 自动更新要求新旧包同一 Developer ID 签名（Squirrel.Mac 校验），未签名包能检查、下载、弹提示，但重启安装会被拒。
- 本地验更新链路：临时改 `publish` url 指向 `http://127.0.0.1:<port>`，出两个 `SIGLA_DESKTOP_VERSION` 不同的包，用 HTTP 服务新包目录、跑旧包。

## 冒烟测试（`e2e/`）

只验壳的装配，CI = `.github/workflows/desktop.yml`。用例约定（独占进程、CSP 探针、`retries: 0`）见 [`e2e/AGENTS.md`](./e2e/AGENTS.md)。
