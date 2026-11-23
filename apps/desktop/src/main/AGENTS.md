# apps/desktop/src/main — 窗口 / 协议 / 安全 / 更新

壳规则见 [`apps/desktop/AGENTS.md`](../../AGENTS.md)。本文件是 main 进程各模块的职责与不变量；改哪个模块读哪一节。

## `src/main/protocol.ts` + `rendererFiles.ts`

`app://sigla/` 从包内读产物（打包后在 `app.asar` 的 `renderer/`，🔒 不放 `extraResources`，ADR-0265 §3）；未命中路由回落 `index.html`，未命中带扩展名资源 404；每个响应带 **enforce** 的 CSP（产物里的 `content-security-policy.txt`，与 web `_headers` 同源生成，缺失即拒启动）

## `src/main/security.ts` + `navigation.ts`

`will-navigate` 只放行本 origin（外链转系统浏览器）、`setWindowOpenHandler` 一律 deny、权限白名单

## `src/main/mainWindow.ts` + `shellState*.ts`

单窗口；记住尺寸 / 位置 / 最大化 / 上次路由（userData `shell-state.json`）

## `src/main/windowChrome.ts` + `windowChromeIpc.ts`

页头即标题栏：macOS `hiddenInset` + 红绿灯定位、Windows `titleBarOverlay`；两平台都开 WCO，web 页头按 `env(titlebar-area-*)` 让位。Windows 控制按钮配色从 design token 求值，随渲染层主题经 IPC 重设。几何常量在 `@sigla/desktop-bridge`

## `src/main/menu.ts`

标准 App 菜单。🔴 Edit 菜单删了 macOS 上 ⌘C / ⌘V / ⌘A 就失效

## `src/main/agentKeyVault.ts` + `agentKeyVaultIpc.ts`

agent 私钥金库：`safeStorage`（Keychain / DPAPI）加密落 userData `agent-keys.json`（0600、原子写）；IPC 只开 get / set / delete，只认本 origin 主 frame、只认 account 的两种槽位键形状；🔒 `isEncryptionAvailable()` 为 false 拒存拒取，不回落明文

## `src/main/shellHardening.ts` + `debugLaunch.ts` / `safeStorageGuard.ts` / `keychainEntry.ts` / `securityIncidents.ts` / `securityNoticesIpc.ts`

壳自身防线（ADR-0265 §3–§4、0273 §5、0277 §10）。**启动自检**：打包版在一切装配前查 `--remote-debugging-*` / `--inspect*` / `NODE_OPTIONS` / `ELECTRON_RUN_AS_NODE`，命中即记 `debug_launch_rejected` 并退出。
**防换钥**：🔴 ready 前（Chromium 一取 key 就进程内缓存，开了 cookie 加密启动即取）经 `security` 只读比对 `<App> Safe Storage` 条目 `cdat` 与 userData `safe-storage-guard.json` 基线；条目缺失 / 被换 / 上次运行解密失败 ⇒ 记 `safe_storage_tampered`、旧 `agent-keys.json` 改名归档、删被换条目让 Sigla 重建，渲染层 toast 提示重新开启交易。
运行期解密失败 / 加密不可用 ⇒ 本次锁金库、提示重启。事故写 userData `security.log` + 待上报队列 `security-incidents.json`（执行器连上 DO 后经 `pending_incidents` 帧补报，回执后清掉，SIGLA-2248）

## `src/main/notifications.ts` + `notificationsIpc.ts`

系统通知（成交 / 强平）：渲染层送来已本地化的文案 + App 内路由，main 只在窗口**失焦 / 最小化 / 隐藏**时弹，点击 → 窗口回前台 + 路由回传渲染层导航（不 reload）。Windows 靠 `setAppUserModelId`（打包 = `appIdentity.mjs` 的 appId，经 `__SIGLA_APP_ID__` 注入；未打包 = execPath）认 App

## `src/main/deepLink.ts` + `deepLinkInbox.ts` + `deepLinksIpc.ts`

深链 `sigla-testnet://`（testnet）/ `sigla://`（mainnet），scheme 由 `appIdentity.mjs` 从 `@sigla/shared-kernel/app-scheme`（与 mobile、bot 共用的「网络 → scheme」表，ADR-0303 §3）取、安装器按 electron-builder `protocols` 注册。只认白名单路由（交易 / 资产 / 金库 / 质押等公开页；
🔒 配对 / 设置 / 设备不开），query / hash 丢弃。冷启动（macOS `open-url` 早于 ready / Windows argv）拼进首次加载 URL，locale 沿用上次路由；热启动（`open-url` / `second-instance` argv）经 IPC 交渲染层就地导航，渲染层订阅前到的那条暂存补投。开发期默认不登记 scheme；
`SIGLA_DESKTOP_DEV_DEEP_LINKS=1` 才登记，且 macOS 只有热启动收得到（未打包时 LaunchServices 拉起的是裸 Electron.app）

## `src/main/appUpdates.ts` + `appUpdatesIpc.ts`

自动更新（electron-updater generic provider，只在打包后启用）：启动查一次 + 每 4 小时，在途不重叠、失败只记日志；后台下载，下好经 IPC 把版本号交渲染层弹「重启更新」toast（文案在 web），点了才 `quitAndInstall`，不点则下次退出时安装。同一版本只通知一次；渲染层订阅时补投已下好的版本。最低客户端版本闸拒了本版本时（ADR-0319 §6）渲染层经 `checkNow` 要求立刻查一轮，并以阻断框收「更新并重启」
