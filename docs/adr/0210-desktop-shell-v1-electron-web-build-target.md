---
status: accepted
date: 2026-10-29
supersedes:
  - 0198-desktop-shell-electron-bundled-web-renderer
amends: []
superseded_by: []
amended_by:
  - 0303-mobile-one-app-per-hl-network
codified_in: []
---

# 0210. 桌面壳第一版：Electron + `apps/web` 的 desktop 构建目标

Date: 2026-10-29

## Status

Accepted（大佬拍板：「不考虑历史负担，按最佳实践都你帮我决策」）。尚未实现。

[ADR-0265](./0265-bot-desktop-node-executor-process-isolation.md)：§3 渲染层产物从 `extraResources` 挪进 `app.asar`（受 asar 完整性校验保护）；§4 安全基线加 fuse 加固（关 `runAsNode` / `nodeOptions` / `nodeCliInspect`，开 asar 完整性与 `onlyLoadAppFromAsar` 等）与打包版启动自检（带 `--remote-debugging-*` 即退出）。

[ADR-0277](./0277-bot-desktop-node-background-commands-and-keychain-open.md) §10：§4 `safeStorage` 加防换钥检测——`agent-keys.json` 在而 Safe Storage 条目缺失或解不开时不静默新建 key，记事故 `safe_storage_tampered`；启动比对条目 `cdat`。

[ADR-0303](./0303-mobile-one-app-per-hl-network.md)：§6「与 mobile 的 `siglaio://` 分开」作废——mobile scheme 实为 `sigla`，改为与桌面共用「网络 → scheme」一张表（`sigla` / `sigla-testnet`），同机冲突靠关掉 iOS App 上 Mac 规避。

Supersedes [ADR-0198](./0198-desktop-shell-electron-bundled-web-renderer.md)。0198 的 Electron 选型与「加载打包产物」两点保留；它的前提「第二阶段桌面内置钱包」已撤销，Tauri 的对比因此作废。另外，0198 计划把壳差异注入 `runtime-registry` slot，本文改为在 `apps/web/src/platform` 按构建目标挑选适配器。

## Context

- **不做内置钱包**：桌面端没有、以后也不做内置钱包。登录只走 Sigla App 扫码配对（ADR-0202 / ADR-0207），所有 master 动作都转到手机，桌面端只持有 agent 私钥。
- **布局与 Web 完全一致**（ADR-0199）：桌面端要的是整个 Web App，差异只在少数几项平台能力。
- **一份构建只对应一个 HL 网络**：`NETWORK` 和 `SIGLA_PUBLIC_API_BASE_URL` 都在构建期写死，生产构建会 `lockNetwork`。
- **server 已为桌面端留好入口**：`CORS_DESKTOP_ORIGINS`，测试里已用 `app://sigla-desktop` 验证；`client: "desktop"`；鉴权全走 Bearer header，不用 cookie。
- **Web 产物默认面向 CF 部署**：landing prerender、`_headers` 里的 CSP（Report-Only）、`worker.ts` 改写，以及依赖 CF SPA fallback 的 browser history 路由。

## Decision

### 1. 选型与形态

- **用 Electron**。不选 PWA：它没有签名安装包、深链和系统安全存储。不选原生（SwiftUI + WinUI）：那等于重写两套 UI。Tauri 唯一的优势（直接链接 Rust 金库）已经没有用处，而 macOS 用 WKWebView、Windows 用 WebView2，同一个高密度交易页要在两种引擎上各调一遍，这一缺点仍然存在。
- **平台**：macOS universal（arm64 + x64）+ Windows x64。暂不做 Linux：用户量小，而且 `safeStorage` 在 Linux 上可能退化为 `basic_text`。
- **按网络出两个 App**：「Sigla」和「Sigla Testnet」，bundle id 不同，可以同时安装。与 Web 的两套部署、mobile 按网络出包保持一致。

### 2. 代码组织：不抽公共包

- **桌面端是 `apps/web` 的另一个构建目标** `build:desktop`。
  - 构建期常量 `VITE_SIGLA_SHELL=desktop`，由组合根（`boot/`）挑选 `platform/` 下的桌面适配器。
  - 适配器包括：client 标识、agent 私钥存储、通知、标题栏留白、对外 origin。
  - 组合根以下的代码不判断自己跑在哪个壳里，也不探测 `window.electron`。另一个壳的实现会被 tree-shake 掉。
  - 产物只含 SPA 壳，不包含 landing、CF postbuild 和 `worker.ts`。
- **`apps/desktop`** 放 Electron 的 main、preload、`app://` 协议、自动更新和打包配置，用 TypeScript 写、electron-vite 构建。它依赖 `web#build:desktop` 的产物（turbo `dependsOn`），符合 ADR-0102 的四桶判据：可以独立部署。
- **`packages/desktop-bridge`**：preload 暴露的 API 由 `apps/desktop` 实现、由 `apps/web` 的桌面适配器调用，两边需要共用同一份类型契约，而 app 之间不能互相 import。这个包只放类型和常量，不放实现。
- **不往 `runtime-registry` 加 slot**：壳能力属于应用层的 platform，不是 context 的 runtime。

### 3. 渲染层从本地加载

- 用 `protocol.handle` 注册 `app://sigla/`，从安装包内读取产物。不用 `file://`：它的 origin 是 null，history 路由和 CORS 都会出问题。不加载远程 sigla.pro：CDN 或域名被劫持时，攻击者就能拿到 preload 暴露的能力。
- 协议处理器自己实现 SPA fallback：未命中的路径返回 `index.html`。
- 启动时恢复上次的路由；首次启动进交易页 `/<locale>/trade/ETH`。

### 4. 安全基线

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。preload 只通过 `contextBridge` 暴露白名单 API。
- `will-navigate` 只放行 `app://sigla`；`setWindowOpenHandler` 一律拒绝，链接交给 `shell.openExternal` 打开。
- **agent 私钥**：桌面适配器通过 IPC 交给 main 进程，用 `safeStorage`（Keychain / DPAPI）加密后落盘。Web 继续用 IndexedDB 存 AES-GCM 包裹的记录。
- **CSP**：把 `cf-postbuild.mjs` 里拼装 CSP 的逻辑抽成共享模块，Web 和桌面都从这里生成。桌面由协议处理器写进响应头，直接 **enforce**。同时清理已删功能遗留的来源（Privy 等）。Web 什么时候改成 enforce 另行决策。（2026-11-03 订正：web 已转 enforce，违规经 report-to / report-uri 报 apps/server `/api/csp-report`，见 SIGLA-1397。）
- server 的 `CORS_DESKTOP_ORIGINS` 按网络配置为 `app://sigla`。

### 5. 与 Web 的适配

- 新增构建期 env `SIGLA_PUBLIC_WEB_ORIGIN`，取值 `https://sigla.pro` 或 `https://testnet.sigla.pro`。分享链接、推荐链接等对外 URL 一律从它取，不再用 `location.origin`。两个壳都改。
- 配对时的 `client` 由平台适配器提供（`web` / `desktop`），不再写死在调用处。

### 6. 原生能力（第一版）

- **窗口与菜单**：`hiddenInset` 标题栏，红绿灯嵌进左栏，左栏顶部和页头作为拖动区。带标准 App 菜单，包括 Edit 菜单，否则 ⌘C / ⌘V 失效。只开一个窗口，记住窗口尺寸和位置。
- **系统通知**：HL WS `userFills` 推来的成交和强平，只在窗口失焦时弹出。Bot 事件通知（ADR-0197 §4）等 Bot 上桌面后再接。
- **深链**：`sigla://`（mainnet）和 `sigla-testnet://`（testnet），与 mobile 的 `siglaio://` 分开，避免同一台机器上抢链接。
- **快捷键**：⌘K、⌘J 只在窗口内生效，不注册系统级全局快捷键。
- **留到第二阶段**：托盘图标、图表弹出为独立窗口。

### 7. 构建、签名、分发

- 打包和更新用 electron-builder + electron-updater（generic provider）。
- **签名**：macOS 用 Developer ID 签名并 notarize。Windows 用 Azure Trusted Signing，不用 EV 硬件 token，适合 CI。
- **分发**：安装包和更新清单放 Cloudflare R2，挂自定义域名（如 `download.sigla.pro`）。CI 用 GitHub Actions，macOS 和 Windows 各一个 runner。
- **发版节奏**：跟着 Web 的 git 晋升走。`develop` 发 testnet App，`main` 发 mainnet App，桌面版本与 Web 始终一致。
- **自动更新**：启动时检查一次，之后每 4 小时检查一次。后台下载完成后提示重启，不强制。

### 8. 第一版范围与测试

- **只发 testnet App**。mainnet 的 Web 构建要等 SIGLA-1722（mainnet users D1）完成，届时 mainnet App 跟着上。
- **不带 Bot**。等 Web 接入 Bot（ADR-0197 / 0201）后桌面端自动带上，届时 bot Worker 的 CORS 也按 `CORS_DESKTOP_ORIGINS` 的方式开。
- **测试**：用 Playwright `_electron.launch` 跑冒烟测试，覆盖启动、交易页、深链和 CSP 无违规。业务 E2E 复用 Web 那套，不重复写。

## Rejected Alternatives

- **把 `apps/web/src` 抽成公共包，`apps/web` 和 `apps/desktop` 作为两个薄壳**：桌面端消费的是整个 App，差异只在几项平台能力，抽包等于纯搬家，复用量为零。TanStack Start 的文件路由绑定在 App 目录上，搬走后路由、Lingui、Tailwind、tsconfig、lint 边界都要重配。
- **运行时探测 `window.electron` 来分支**：每处分支都会把两个壳的代码一起打进产物，判断散落在各处，也违背了「组合根以下不感知壳」。
- **单个 App 在运行时切换网络**：Web 构建是锁定网络的，这么做等于把 Web 改造成能在运行时切网络。
- **Tauri / PWA / 原生 / 加载远程 URL / `file://`**：理由见 §1、§3。
- **electron-forge**：它的自动更新依赖 update.electronjs.org 或自建服务，私有分发和多渠道支持不如 electron-updater 成熟。
