---
status: accepted
date: 2026-06-21
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 原生移动 App = React Native（Expo）独立壳，复用三层 React-free 内核

## Status

accepted（2026-06-21，移动端技术选型 grilling 产出）。

## 背景

要为本项目做原生移动 App。候选是 Flutter 与 React Native，社区印象「主流交易所多用 Flutter」。
核查后该印象不成立：头部 CEX 真实分布是**原生为主 + React Native 次之**，Flutter 在头部里是少数派；
**Coinbase 是公开确证、且持续投入（至 2024 官方发声）的 React Native 客户端**，其选型三理由（TS 资产厚、
web 工程师能上移动端、单 codebase）逐条命中本项目。

更关键的是本项目并非第一方绿地：我们是 Hyperliquid 的**下游第三方客户端**，最贵、最易错的金融内核
（HL ACL / `HyperliquidTransport` / BigNumber calculators / entities / VO / `OrderSession` / WS 解码）
已被「三层 React-free」铁律（ADR-0007）切成**平台无关的纯 TS**。实证扫描确认其干净度：
`features/*/src` 非 ui 层对 `window`/`document`/`localStorage`/`navigator` **零引用**；`shared-kernel` 非 ui
仅 `wsTap`（DEV）+ `NetworkConfig`（无硬依赖、安全降级）；`usePerpMarkets` 等读 hook 纯 React Query+Zustand、
无 react-dom。选 RN ⇒ 这些一行不改直接复用；选 Flutter ⇒ 全部用 Dart 重写一遍，对金融 App 是正确性自残
（HL 多非典型实现：5 sig figs、signed PnL、tier 递推 deduction……二次踩坑 + 双实现长期漂移）。

## 决策

1. **原生移动 App 用 React Native + Expo（dev client 模式）**，作为 `apps/mobile` 独立可部署壳，进同一 TurboRepo。
   选 Expo 因 Privy 有一等 `@privy-io/expo`（吐 EIP-1193 → 喂现有 viem）、Skia/Reanimated/TradingView 等原生模块
   走 dev client 不受托管限制。
2. **复用边界**：`shared-kernel` + `features/*` 的 `domain/application/infrastructure` + 无 JSX 的读 hook（headless）
   **直接复用**；不可移植的是 `uikit`（shadcn/Radix web）、`hyperliquid-auth`（Privy web 栈）、各 `features/*` 的
   JSX View 组件。
3. **UI 落点对称 ADR-0010**：mobile 整页/路由装配归 `apps/mobile`，`features/*` 仍只发布 headless published language；
   **不**在 context 包内开 `ui/native`（避免领域包同时背 web-React 与 RN 两套 UI 依赖；YAGNI，真到多端共享 UI 再抽）。
4. **signer 复用 `TradingSigner` 契约**：account 作 Supplier 已导出 `createTradingSigner`（DI 缝）；将来 mobile 写路径
   只需写 native 版 `useTradingSigner`（从 `@privy-io/expo` 派生）塞进同一契约。
5. **首步范围 = 一条只读纵切**（永续市场列表 / testnet）证伪「内核可在 Hermes 复用」，唯一核心未知 = HL SDK 的
   `WebSocketTransport`/`HttpTransport` 在 Hermes 跑通（预计补 polyfill）。**不**在首步引入 Privy/签名/图表/样式地基。

## Considered Options

- **Flutter** — 被否。第一方绿地才适用；本项目选它 = 重写全部已分层好的 TS 金融内核，正确性风险 + 双实现漂移。
  「主流交易所都用 Flutter」经核查证伪（头部是原生 + RN）。注：RN 高性能 K 线走 Skia，与 Flutter 底层同一渲染引擎，
  「Flutter 图表才够快」不成立。
- **bare React Native CLI** — 被否。Privy 的一等路径是 `@privy-io/expo`；Metro+pnpm+原生链接全手动，徒增负担。
- **context 包内 `ui/native`（Q3-B）** — 被否，理由见决策 §3。

## Consequences

- **样式地基另案**：web 用 Tailwind v4（CSS-first，token 锁在 web-only `theme.css` + `document` 切换）；
  NativeWind 生产版仅支持 TW v3、v5（对齐 v4）尚 pre-release，且**当前无平台中立 token 源**（`theme.css` 注释指向的
  `tokens/` 目录已不存在）。故移动端样式方案 + **设计 token 抽平台中立源**独立立项评估，首步纵切用 raw `StyleSheet` 占位。
- **pnpm × Expo**：本仓库 pnpm 默认 isolated/symlink（无 `node-linker` 覆盖）；mobile 的 Metro 需开
  `unstable_enableSymlinks` + `unstable_enablePackageExports` + watchFolders 并 pin React/RN 单例，**不**切全仓 hoisted。
- **testnet 引导**：`networkConfig` 默认 mainnet、`getPerpsRuntime()` 懒构造；mobile 须在首屏挂载前调一次
  `networkConfig.switchNetwork("testnet")`（缝已存在，无需改 perps）。
- **术语**：本仓库既有「mobile / 移动端」指 `apps/web` 响应式布局（ADR-0021/0023），与本 ADR 的「原生 App」同词异义，
  见 CONTEXT-MAP 术语约定。
