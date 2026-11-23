---
status: accepted
date: 2026-11-01
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0230. Bot 线程本地副本：加密落盘、只作展示

Date: 2026-11-01

## Status

Accepted（2026-11-01，大佬拍板）。

配套：[ADR-0229](0229-bot-thread-incremental-sync-protocol-and-shell-neutral-thread-store.md)（增量同步握手的 `since` 来自本副本）。延续：服务端永不是金融状态权威（[ADR-0083](0083-apps-server-standalone-hono-cross-origin-api.md)）的同一精神，本地副本更不是。

## 背景

只靠内存缓存，切换 bot 能秒开，但冷启动（刷新页面、重开 App / 桌面）仍然要经过「骨架 → 内容」，还要等换票和握手。大佬给的原则是体验优先、不留债，所以冷启动也要首帧就是内容。

线程里有持仓解读、下单确认与回执等敏感内容，落盘必须加密，并且有明确的清除时机。

## 决策

### 1. 存什么

- 每个 bot 只存：最近 50 条消息、线程版本号、[[阅读锚点]]。
- 不存 ticket、会话 token、凭证。
- 不存[[未读分界]]，它每次由握手下发。

### 2. 存在哪、怎么加密

| 壳 | 存储 | 密钥 |
|---|---|---|
| web 与 desktop（同一份渲染产物） | IndexedDB | WebCrypto AES-GCM。密钥是 `extractable: false` 的 `CryptoKey`，同样存在 IndexedDB，以结构化克隆存取 |
| mobile | ~~MMKV 加密实例~~ → `expo-sqlite/kv-store` 存密文，`expo-crypto` 原生 AES-GCM 加密（见下方修订） | 随机密钥放 Keychain，沿用 InstallGuard 语义：卸载重装即失效 |

- **修订（SIGLA-1899，2026-11-01 大佬拍板）**：mobile 不用 MMKV。MMKV 已被 [ADR-0125](0125-mobile-storage-layer-expo-sqlite-kv-store-replaces-async-storage.md) 决策 2 否决（判据⑥ ③态 ×2，见 ADR-0126 §4），本 ADR 起草时没有对到这一条。改用已准入的件，零新依赖：密文存 `expo-sqlite/kv-store`（键前缀 `sigla:bot-thread:`）；`expo-crypto` 原生 AES-GCM-256，每条随机 IV，「所有者 × bot」作 AAD；32 字节随机钥 base64 存 `expo-secure-store`（`WHEN_UNLOCKED_THIS_DEVICE_ONLY`）。清全部时先删钥再删记录。web 的「操作串行、清除后不被更早的写回填」同样成立。实现在 `apps/mobile/src/platform/bot/threadReplica.ts`。
- 存储由壳通过 `BotRuntime` 注入，headless 只依赖一个副本接口（读 / 写 / 清）。
- web 加密防的是磁盘取证和其他程序读文件；防不了同源 XSS，XSS 本来就能直接读内存里的线程。这个边界写进注释，不夸大。

### 3. 只作展示

- 副本只在[[已同步]]之前画线程，从不参与判定：不判[[空线程]]，不判未读，不判确认卡是否仍可批准。
- 卡片上的金融数字是历史快照，照原样展示。确认卡能否操作只认服务端同步回来的状态；同步前一律不可点。

### 4. 何时清

- 所有者登出、会话被拒（`settleRejectedSession`）、bot 被删（`bot_deleted`）、切换账户：清除对应副本。
- 握手判定游标不连续：丢弃该 bot 的整份副本（参照 Zulip：缓存不连续时宁可不用）。
- 写入时按消息条数截断，不做 TTL。版本号对不上时由握手纠正。

## 后果

- 冷启动首帧就是上次看到的线程；同步后增量对账。
- 多了一个需要随身份生命周期清理的存储，清理挂在已有的三个分支上，不另开路径。
- 被否决的方案：
  - **只用内存**：冷启动仍会跳；
  - **web 不落盘、只 mobile 落盘**：两壳行为不一致，headless 要分叉；
  - **明文 IndexedDB**：线程含持仓与下单回执；
  - **desktop 走 `safeStorage`**：要多一条 IPC，与 web 分叉。desktop 渲染层就是 web 产物，同一套 WebCrypto 足够。
