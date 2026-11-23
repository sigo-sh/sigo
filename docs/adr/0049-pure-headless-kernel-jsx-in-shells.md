---
status: accepted
date: 2026-06-30
supersedes:
  - 0034-platform-neutral-default-export-headless-and-web-subpath
amends:
  - 0010-context-ui-internal-layout-and-page-boundary
superseded_by: []
amended_by: []
codified_in: []
---

# feature context 收敛为纯 headless 内核：单一 `.` 门，web/native JSX 各回壳

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-30 `/grill-with-docs` 会话定案；2026-07-01 **perps 试点落地**——issue01~09 全实现，`@sigla/perps` 已收敛为纯 headless 单 `.` 门、`web.ts` 退役、51 组件 + chart + toast 绑定回 `apps/web/src/app/trade/`，全闸绿）。其余 7 个 context（spot/vaults/staking/funds/portfolio/outcome/account）仍为过渡态（`.`+`/web` 双门），按本 ADR 模式逐个滚动迁移。**supersedes [ADR-0034](./0034-platform-neutral-default-export-headless-and-web-subpath.md)**（`/web` 子路径退役）；**部分 amends [ADR-0010](./0010-context-ui-internal-layout-and-page-boundary.md)（落地其"平台渲染归 app"全集）、[ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md)（决策2 catalog 归属随 JSX 走）、[ADR-0026](./0026-unified-trade-surface-panel-assembly-at-app-layer.md)（panel 物理落点回 apps/web）**。

## 背景

ADR-0034 把出口门反转成 `.`=平台中立 headless、`/web`=web JSX View，解决了「RN/Hermes 一 import barrel 即被 web 栈拉崩」的硬障碍。但它留下一个**结构性不对称**——web JSX 住在 context（`@sigla/<ctx>/web`），native JSX 住在 `apps/mobile`。`apps/mobile` 长出多 tab 后，这个不对称的代价显形：

1. **单一消费方的代码住进"共享"包**：`features/<ctx>/web/` 的唯一消费方是 `apps/web`，`features/<ctx>` 里若再加 `native/` 其唯一消费方是 `apps/mobile`。一个包之所以叫**共享内核**是因为内容**被多壳复用**；单壳私有 JSX 享受不到任何"共享"，只是被塞进了共享包。判据应是：**代码和它唯一的消费方同住**。
2. **平台工具链侵入 context**：只要 context 里有 web JSX，它的依赖图就拖着 `react-dom`/`@sigla/uikit`/`lucide`/`charting-library`；`arch-headless-purity` 探针得**逐 context 做传递闭包**才能守住 `.` 门纯净。
3. **双出口纪律 + `/web` 增殖**：每个 context 维 `.` 与 `/web` 两套出口易漂移；若 mobile 将来要共享 native 面板还会冒出 `/native`，门越加越多。
4. **ADR-0010 只兑现了一半**：「整页 / 平台 UI 渲染归 app 壳」对 web 没完全落地——富面板仍在 context。

核心洞察:context 的**本职是平台中立内核**,JSX(无论 web 还是 native)是壳的职责。把 JSX 留在 context 只为"和领域挨着",而这种内聚用 **headless 契约**就能拿到——壳里的 View `import { usePositions } from "@sigla/<ctx>"`,耦合通过 headless API 流动,不需要物理同目录。

## 决策

**每个 feature context 收敛为纯 headless 内核——单一 `.` 门,零渲染器 JSX:**

1. **单一 `.` 门 = 唯一 Published Language**。context 的传递闭包**只 import `react` + 平台中立库**(zustand / @tanstack/react-query / bignumber / @sigla/shared-kernel …),**永不**碰 `react-dom` / `react-native` / `@sigla/uikit` / `@sigla/widgets` / `lucide-react` / `@sigla/charting-library`。`web.ts` / `/web` 子路径**退役**。
2. **所有渲染器 JSX 各回壳**:web JSX → `apps/web/src/app/{trade,funding,…}`(mirror 现有 feature 分组,`trade/` 已在);native JSX → `apps/mobile`(本就在此)。两壳都只消费 `.`。
3. **context 内部分层**:`domain/` `application/` `infrastructure/`(React-free·中立)+ **`headless/`**(仅 `react`·中立;`hooks/ stores/ providers/`)。`headless/` 是被「三层 React-free」铁律逼出的独立层(React 进不了 application)。
4. **React-free 纯函数归位**(原 `ui/services` selector / `ui/format`):中立 view-model 塑形 → `application/`**按 feature colocate**(`positionCellSelectors→application/position/`),经 `.` 门发布两壳共用;web-presentation 专属塑形 → 跟 JSX 回 `apps/web`。通用格式化(`datetime`)提 `@sigla/utils`,领域专属(`twapTime`)留 `domain/`。
5. **处置准则**(决定什么搬、什么留):
   - **shell-binding-over-headless-core**(toast 类 hook = headless core + `submitToast` 绑定):**反转 seam**——core 留 `headless/`(toast-free),binding wrapper 搬 `apps/web`,两壳各绑各的反馈。
   - **platform-bound**(chart 类 hook,本质绑 `charting-library` 的覆盖物 API):**整体搬 `apps/web`**,无 core 可留。
6. **i18n catalog 随源串走**:JSX 串(`<Trans>` / `` t`…` ``)绝大多数随 JSX 搬 `apps/web`,extract 进 `apps/web/locales`;context catalog 缩到 **headless 残留串**(如 `orderFeedbackMessage` 文案)。这部分翻转 ADR-0012 决策2(context 自持全量 catalog)。
7. **守护改写**:
   - React-free 铁律 → 「React 只准进 `headless/` 与 `apps/*`」;
   - 新增 「web 栈(uikit/dom/lucide/widgets/charting)只准进 `apps/*`」;
   - 「禁深 import `@sigla/*/src/*`」铁律**扩到 `apps/web`**(壳只走 `.` 门);
   - `arch-headless-purity` 探针**简化**为「context import 零 UI 栈(web 与 native 皆禁)」——不再需要逐 context 传递闭包分类,断言更强更简;`scripts/arch-scopes.mjs` 同步。
8. **序列 = 渐进**:**perps 试点(最难先过——51 组件 + 全订单类型 + chart + 签名活路径,压满全部风险)** → **1 PR / context** → 过渡期接受**混合态**(perps 纯 headless、其余 7 个暂留 `/web`,lint 双容忍,CONTEXT-MAP 标注进度)。

## Considered Options

- **A 维持 ADR-0034(`.` + `/web`)**:零改动,但不对称依旧、单壳私有 JSX 留共享包、双出口纪律、`.` 门要逐 context 探针守纯净。**否**——病根没治。
- **B context 同拥双渲染器(`/web` + `/native`)**:对称,但把**两套平台工具链**拽进 context,单壳私有 JSX 双份塞一个包,`.` 门要分别证不漏对方栈。**否**——唯一能翻盘的条件是「同平台多壳」(如 apps/web + 嵌入式 web widget);Sigla 现状一 web 壳 + 一 mobile 壳,可预见不裂第二壳,故不成立。
- **C 纯 headless 内核 + JSX 各回壳(本 ADR 选)**:依赖方向最干净(平台关切全按在叶子壳上,context 在 web/RN/SSR/未来任何壳零改动编译)、单一 `.` 门 = 唯一契约、web/mobile 完全平权、彻底落地 ADR-0010。代价 = `apps/web` 变厚(承接富面板)+ 一次性大迁移。**选**——代价正是本架构 thesis 已背书的取舍。

## Consequences

- **context 出口**:每包删 `web.ts`,`package.json` exports 收为 `.`(+ `./i18n` 若仍有 headless 残留串)。`.` 门须发布搬走面板所需的全部符号,coverage 探针守缺口。
- **apps/web 变厚**:承接 ~51 个 perps web 组件 + chart widget + toast binding,落 `apps/web/src/app/{trade,funding,…}`,`.test.tsx` 跟组件 colocate。壳里只剩**纯渲染**(consume headless hook → 映射平台组件),可共享逻辑全在 `domain/application/headless`。
- **apps/mobile 不变**:本就渲染在壳内、只消费 `.`;0034 时代已 0 处碰 `/web`,无需改。
- **探针/lint 净简化**:`arch-headless-purity` 从「分类 `/web` vs `.` 传递闭包」降为「context 零 UI 栈」单断言。
- **过渡风险**:试点期两套约定并存,ADR 显式声明过渡态;签名活路径(perps 下单/平仓/改杠杆/调保证金)迁移**须 testnet QA 不回归**,沿用各 context 既有签名闸。
- **后续滚动**:其余 7 个 context 重复本模式,每个一 PR;滚完后 `features/*` 全部 = 纯 headless,`apps/*` 全部 = 薄壳 + 自渲染。

## Addendum (2026-07-05)：portfolio 活动视图模型门被 mobile 复用 + TWAP 明细下推内核

mobile History 屏（`apps/mobile/src/screens/history/`）落地时印证本 ADR 的「壳只渲染」thesis：

- **复用同一 `.` 门**：mobile 与 web `/portfolio` 消费**同一个** `@sigla/portfolio` `usePortfolioActivity`——后者返回**已格式化的视图模型行**（`PortfolioActivityData`，时间/价格/USDC/涨跌色内核算好）。两壳各自用 RN / DOM 渲染这批平台中立字符串行，零格式化重复、零口径漂移。视图模型门（非仅 entity/hook）作为 Published Language 被多壳复用，是本 ADR「单一 `.` 门 = 唯一契约」的自然延伸。
- **TWAP 明细下推内核**：mobile History 的 TWAP tab 需 Active/History/Fills 三子表（官方交易页形态），而 `usePortfolioActivity` 只投影 Active。按「派生/格式化归内核、壳只渲染」，新增 `usePortfolioTwapActivity`（History/Fills 视图模型，惰性挂载）+ 抽 `portfolioActivityFormat.ts` 共享格式化 helper（两 hook 单一事实源），**而非**在 mobile 壳内重抄格式化。
- **反面守住**：mobile 未消费 perps 各 entity hook 再自行格式化（那会把 ~250 行格式化逻辑在壳内重造 → 漂移）。凡「对 DTO/entity 的展示派生」一律留在内核视图模型层。

裁决留痕：本次砍掉设计 mockup 的 "Position History" tab——HL 官方 app（`/portfolio`）无此面、info endpoint 亦无 closed-position 源（须从 `userFills` 客户端派生），按「HL 业务以官方为准」不实现。详见 `.scratch/mobile-history/PRD.md`。

## Addendum (2026-07-25)：`/server` 子路径门 = 运行时目标轴，与已退役的 `/web` 不同源

[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md)（`apps/server` 独立 Hono 服务）给 `contexts/prediction` 开了第二扇门 `exports["./server"]`。这**不推翻**本 ADR 的「纯 headless 单 `.` 门」——两次开门分的是**不同的轴**：

- **本 ADR 退役的 `/web` 分的是「平台 UI 轴」**：门后是 DOM/uikit/lucide 的 JSX 渲染器。退役理由 = 渲染器该按在叶子壳上，context 不该拥有任一平台的 UI 栈。这条结论**继续成立**，`/server` 门后没有一行 JSX。
- **`/server` 分的是「运行时目标轴」**：门后是**只能在服务端跑**的面（Gamma ACL 的翻页聚合 + domain 投影），它平台中立、React-free、无 UI 栈——正是本 ADR 想要的那种代码，只是消费方是 Worker 而非壳。

判据实测支撑：`contexts/prediction/src/infrastructure/gamma/*` 的完整 import 面只有 `ky` + `../../domain/*`，零 react / zustand / shared-kernel / account——**边界本就干净，`/server` 只是把它显式化**。

反向的代价是本 Addendum 存在的理由：不开这扇门，服务端消费方只能吃 `.` 门 barrel，而 barrel 会把 `headless/hooks/*` 拖进来（zustand store 有模块级副作用，esbuild 剥不掉）。ADR-0083 实测：Worker bundle 250.85 KiB 里混着 17KB `react.production.js` + 16KB `zustand/middleware`。**单门原则在服务端消费方这里会反噬。**

约束（lint 强制，见 ADR-0083 D4）：

- `apps/server/**` 只准 import `@sigla/*/server`，**禁** import `.` 门、**禁** import React
- `/server` 门后**禁** React 与任何 UI 栈（与 `.` 门同规格，`arch-headless-purity` 覆盖）
- 只有**确有服务端消费方**的 context 才开此门（YAGNI；当前仅 `prediction`）
