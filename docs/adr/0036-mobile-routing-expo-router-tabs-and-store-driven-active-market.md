---
status: accepted
date: 2026-06-22
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0119-mobile-bottom-nav-headless-tabs-height-is-a-design-constant
codified_in: []
---

# 移动端路由 = Expo Router 文件路由 · 5-tab + root-Stack overlay · active-market 由 store 驱动

## Status

accepted（2026-06-21，移动端路由方案 grilling 产出）。承接 [ADR-0033](./0033-native-mobile-app-react-native-reusing-react-free-core.md)（RN+Expo 壳）、[ADR-0034](./0034-platform-neutral-default-export-headless-and-web-subpath.md)（headless 复用边界）、[ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md)（UI 原语 + `@gorhom/bottom-sheet` Sheet 底座）。落地 `apps/mobile` 从 prototype 导航升为正式路由方案。

## 背景

`apps/mobile` 已有可运行的 expo-router（root `Stack` + `(tabs)` 两 tab + `market/[coin]` 详情屏），但只是「让只读纵切 prototype 能导航」的程度——未立案、与设计稿不符、只覆盖两屏。

**导航权威 = 设计稿 `docs/design-system/mockups/Hyperliquid-builder-App/src/app.jsx`**（standalone mockup）。它用 `tab` / `overlay` / `picker` / `connected` 四个 state 表达三层导航：

- **5 个底部 tab**：`markets` · `trade` · `earn` · `bot` · `portfolio`；
- **8 个全屏 overlay**（有 back、`showNav = connected && !overlay` 即**隐藏 tab bar**）：`chart` · `transfer` · `history` · `referrals` · `leaderboard` · `fees` · `notifications` · `preferences`；
- **1 个 Sheet**：`MarketPicker`（搜索选币，从 Trade/Chart 拉起，`onPick` 写当前交易对 `sym`）；
- **onboarding 门**：`connected` 为假时 `OnboardingScreen` 全屏接管。

关键约束：设计稿是**原生 App 独立设计**，不照搬 `apps/web`（web 有 `$locale` 段、`DeeplinkDialog`、`webBridge`、hamburger sheet ADR-0023——这些都是 web/响应式 web 特例，原生不继承，见 ADR-0034 起「术语 mobile=响应式 web 勿混」）。本仓库另有既定决策 **active-market = perps application 平台中立 store、URL 降级为 web adapter、去 prop drilling**（memory `perps-active-market-state`），mobile 路由须与之对齐而非自立一套。

## 决策

1. **Router = Expo Router（file-based）**，加开 typed routes（`experiments.typedRoutes`）。底层即 React Navigation，白送 linking / typed routes / web export；交易 App 路由声明式可枚举，file-based 正中靶心，裸 React Navigation 命令式无收益。

2. **5 tab 对齐设计终态**：`(tabs)/` = markets · trade · earn · bot · portfolio。**不继承** web 的 hamburger sheet（ADR-0023 是响应式 web 的导航，不是原生）。tab→context：Markets/Trade←`perps`(+spot/outcome)、Earn←`vaults`+`staking`、Portfolio←`portfolio`+`account`、**Bot←无 context（见 §8）**。

3. **无全局 auth gate**：root 启动 redirect `/(tabs)/markets`，公开浏览。登录不是路由门，而是**上下文触发**——Portfolio 未登录就地渲 `LoginPanel` 空态，写动作（下单/出入金）在动作点拉起登录 sheet，均不拦浏览。**故意分叉** mockup 的 `connected` 全屏门（那是设计便利）。契合本仓库 read-identity 架构。

4. **active-market 由 store 驱动，Trade tab 无参**：当前交易对单一事实源 = perps application 平台中立 store。`app/(tabs)/trade.tsx` **无 coin param**；Markets 选币 / 持仓点 coin / deeplink / picker 全部走**同一条「写 store + navigate」seam**。**删除 prototype `app/market/[coin].tsx`**（设计稿无独立市场详情屏——选币即切到 Trade tab，盘口/成交就是 Trade 屏本体，全屏看图另走 Chart overlay）。

5. **8 个 overlay = root `<Stack>` 里 `(tabs)` 的同级兄弟屏**（非 per-tab 嵌套）。push 时盖住 tab bar、back 单步回「当时所在 tab」——精确还原 mockup 的「单一 overlay state + 隐藏 nav + 单步出」语义；这些屏多为跨 tab 的流/设置（transfer 从 Portfolio、chart/history 从 Trade），不属任一 tab 的浏览历史。presentation：`chart/history/referrals/leaderboard/fees/notifications/preferences` = push；`transfer` = modal（`?mode=deposit|withdraw|internal`）。每屏 file-tree 免费可 deeplink。

6. **选币 picker = `@gorhom/bottom-sheet` 屏内组件（非路由）**：从 Trade/Chart 经 `BottomSheetModalProvider` + ref/context 拉起，pick → 写 active-market store → dismiss（复用 §4 的 seam）。复用 ADR-0035 已定/已落的 Sheet 底座，**无新增依赖**。picker 不可 deeplink（本就不该）。

7. **deeplink 分两阶段**：
   - **现在**：仅 custom scheme `siglamobile://`。市场链接 `siglamobile://trade/BTC` 走**薄 redirect-adapter 路由**（读 coin param → 写 store → `router.replace("/(tabs)/trade")`，URL 永不成为 trade 屏的状态源）；root 兄弟屏（`transfer?mode=`、`preferences` 等）file-tree 免费派生。
   - **延后**：universal / App links（`https://<域名>/…` 直开 App）——依赖 ① web 域名 ② 托管 `apple-app-site-association` / `assetlinks.json` ③ 与 web `$locale` 路由形状对齐，属跨 surface + 运维依赖，挂起不现拍。通知 deeplink（成交→Portfolio、爆仓→trade/币）map 里预留、不建（暂无 push）。

8. **Bot = deferred stub tab**：tab bar 5 格按设计终态钉死，`app/(tabs)/bot.tsx` 占位（coming soon）。设计稿 Bot = Grid/DCA/TWAP/Smart-Rebalance 策略机器人，但 **HL 原生只有 TWAP 这一 order type，Grid/DCA/Rebalance 非协议原语**（需常驻服务端跑策略 + agent 反复签名 + 资金托管），对「读身份 + builder code」客户端是独立大 scope。backing context 与 HL 承载形态**阻塞于独立可行性 spike + 后续 ADR**，不阻塞其余 4 tab 落地。

## Considered Options

- **Router：裸 React Navigation 命令式** — 否。仅在运行时动态拼 navigator 时才赢；交易 App 路由可枚举，file-based + typed routes 净优。
- **overlay：per-tab 嵌套 stack（B）** — 否。默认保留 tab bar、back 留在 tab 内部历史，与设计稿「隐藏 nav + 单步出」相悖且要反向 hack 关 tab bar；overlay 多跨 tab，塞进某 tab 语义别扭。
- **Trade tab 带 coin 路由段（每市场一个可分享 URL 实例）** — 否。会让路由持有业务态、与既定 active-market store 决策分叉；改用 store + deeplink redirect-adapter，单一事实源在 store。
- **选币 picker = 原生 sheet 路由（`react-native-screens` formSheet）** — 否（虽零依赖、router-native）。本仓库已采 `@gorhom/bottom-sheet`（ADR-0035，设计保真 > 原生手感），picker 复用之即可；为它单开原生 sheet 路由反而双轨。
- **保留 mockup 的全屏 onboarding 门 / `(auth)` group 包住 tabs** — 否。与 read-identity「浏览公开、登录按需」相悖；HL 行情本就免登录可看。
- **现在就上 universal/https links** — 否。跨 surface + 运维依赖未就绪，过早绑定 web 路由形状。
- **先上 4 tab（去 Bot）、scope 清了再加** — 否。将来 tab bar 4→5 要重排居中；保留 5 格 stub 一次成型、stub 成本低。

## Consequences

- **删除** `app/market/[coin].tsx`（prototype 详情屏，设计稿无此屏）；其只读盘口/成交内容归入未来 Trade 屏本体。
- **新增** root 兄弟屏一批（chart/history/transfer/settings 族）+ 市场 deeplink 的 redirect-adapter 路由；`app/_layout.tsx` 已包的 providers 再加 `GestureHandlerRootView` + `BottomSheetModalProvider`（gorhom 底座，ADR-0035 已引入）。
- **目录终态形状**（示意）：
  ```
  app/
    _layout.tsx                 // root Stack + providers
    index.tsx                   // redirect → /(tabs)/markets
    (tabs)/_layout.tsx          // 5 tab
    (tabs)/{markets,trade,earn,bot,portfolio}.tsx
    chart.tsx history.tsx transfer.tsx   // push / modal overlay（root 兄弟）
    settings/{preferences,notifications,referrals,fees,leaderboard}.tsx
    market/[coin].tsx           // ⚠️ 复用路径但语义改为 deeplink redirect-adapter（写 store + replace），非详情屏
  ```
- **route 文件保持薄 wrapper** → `src/screens/*`（消费各 `@sigla/<ctx>` 默认 `.` headless 门，ADR-0034）；业务/数据不进 `app/`。
- **阻塞项挂起**：① Bot backing context + HL 非原生自动化可行性 spike；② universal/https links（依赖 web 域名 + AASA 托管 + 与 web `$locale` 对齐）。二者均不阻塞 4 tab + overlay 落地。
- **typed routes 开启**后 `market/[coin]` 等 param 编译期类型化。
