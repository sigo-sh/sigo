---
status: superseded
date: 2026-10-26
supersedes: []
amends: []
superseded_by:
  - 0210-desktop-shell-v1-electron-web-build-target
amended_by: []
codified_in: []
---

# 0198. 桌面壳：Electron 加载打包的 Web 产物，原生能力经 preload 注入

Date: 2026-10-26

## Status

Superseded by [ADR-0210](./0210-desktop-shell-v1-electron-web-build-target.md)（2026-10-29：撤销桌面内置钱包，壳差异改为 `apps/web` 的 desktop 构建目标 + platform 适配器）。原：Accepted（桌面端设计会话，大佬选型 Electron）。尚未实现。

登录方案文档原倾向 Tauri（第二阶段可直接链接 Rust 金库），本文改为 Electron。桌面内置钱包仍是第二阶段、另立项。

## Context

桌面端第一阶段是 Web 的原生壳，布局与浏览器 Web 完全一致（[ADR-0199](./0199-web-information-architecture-collapsible-sidebar-and-bot-dock.md)），差别只在标题栏与原生能力。

选型取 Electron：渲染内核随包分发，三平台像素一致；Tauri 在 macOS 用 WKWebView、在 Windows 用 WebView2，交易页这种高密度界面要按两套引擎各调一遍。代价是包体与攻击面更大，靠下面的加固兜住。

## Decision

### 1. 落点

- 新建 `apps/desktop`：Electron main、preload、打包与更新配置。它是可独立部署的壳（ADR-0102 四桶判据）。
- 渲染层就是 `apps/web` 的构建产物，不 fork 页面代码。壳差异经 `packages/runtime-registry` 的 slot 注入（标题栏留白、通知、安全存储），`apps/web` 不判断 `window.electron`。

### 2. 加载本地产物，不加载远程 URL

- 产物打进安装包，经自定义协议（如 `app://sigla/`）服务，不用 `file://`。
- 离线可启动，代码随签名包分发，CDN 被劫持不影响桌面端。
- 版本随桌面包发布；自动更新用签名包（macOS 签名 + 公证，Windows 代码签名）。

### 3. 安全基线

- `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；preload 只经 `contextBridge` 暴露白名单 API。
- 严格 CSP；`will-navigate` 只放行本应用源；`setWindowOpenHandler` 一律拒绝并交 `shell.openExternal`。
- 第一阶段没有 master 密钥层。agent 私钥用 `safeStorage`（Keychain / DPAPI / libsecret）包裹后落盘，强于浏览器侧存储。

### 4. 原生能力（第一阶段）

- 标题栏 `hiddenInset`：红绿灯嵌在左栏左上角，左栏顶部与页头为拖动区。
- 系统通知（Bot 事件，ADR-0197 §4）、`sigla://` 深链、⌘K 命令面板与 ⌘J 呼出 Bot 的全局快捷键。
- 第二阶段：图表弹出为独立窗口、托盘图标。

## Rejected Alternatives

- **Tauri**：系统 WebView 跨平台不一致；「直接链接 Rust 金库」只惠及尚未立项的第二阶段。
- **壳加载远程 sigla.pro**：离线不可用，CDN 或域名被劫持即桌面端被劫持。
- **桌面独立布局**：两套 IA 双倍设计与 QA 成本，体验差异没有收益。
