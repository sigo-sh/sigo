---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0053-shell-directory-structure-role-buckets
  - 0059-i18n-string-literal-leak-descriptor-up-copy-and-cjk-lint-guard
  - 0243-bot-shared-two-shell-copy-in-context
  - 0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard
  - 0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit
superseded_by: []
amended_by:
  - 0343-trading-kernel-headless-shared-lingui-copy-for-trade-contexts
codified_in: []
---

# 0331. 两壳收敛：镜像逻辑进 context `headless/`、功能目录树同构、壳内公式与百分比归内核、包体与启动预算

Date: 2026-11-18

## Status

Accepted（2026-11-18，SIG-53 打磨会话代拍板，大佬授权「不背历史包袱、按最佳实践代拍板」）。落地票 SIG-53（父）及其子票。i18n 单一源 catalog 另见 `0332-i18n-single-source-catalog-generated-per-shell`。

- **承** `0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate` §5：下沉到 context 的东西经 `.` 门发布时只能是类型、`use*`、`*Provider`、装配件；壳测试经 `/testing` 门的 fake runtime，不 `vi.mock` 包根。
- **承** `0327-bot-agent-layering-capability-contexts-and-composition-root`：bot 相关镜像文件的落点是 SIG-51 重切后的核心 / 能力 context，不是今天的 `contexts/bot`。
- **修订** `0053-shell-directory-structure-role-buckets`：两壳功能目录树同构（§3）。
- **修订** `0059-i18n-string-literal-leak-descriptor-up-copy-and-cjk-lint-guard` 决策 1 与 `0243-bot-shared-two-shell-copy-in-context` §1：两壳共用的文案由 context `headless/` 产成句字符串，lingui 只准进 `headless/`（§2）。
- **修订** `0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard` 决策 5 的「持有比率的 callsite 自己 `.times(100)`」：给比率一个出口（§4）。
- **修订** `0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit`：`apps/mobile/src/ui` 不依赖任何业务 context；按钮 variant / size 词表与 web 共用类型契约（§5）。

## 背景（2026-11-18 实测，develop `52a63591e8`）

- 两壳排除测试与生成物后 web 约 15.4 万行、mobile 约 15.6 万行，约 80% 是 JSX。业务规则在内核，但 mobile 以「镜像 web」的方式再写一份非 JSX 逻辑：mobile 144 个非测试文件注释自述「同 web / 镜像 web / 对齐 web」；同名非测试源文件 177 个名字，其中 `.ts` 61 个。例：`botAvatarGeometry.ts` 两壳零差异；web `pages/bot/chat/routines/routineForm.ts` 与 mobile `screens/bot/routines/useRoutineForm.ts` 表单校验双写；`deploymentEvents.ts`（策略部署事件分类，属 strategy）双写；`orderStatusText.ts` 与 mobile `historyCards.tsx` 的订单状态文案表双写。同步只靠注释，没有闸。
- 目录不同构：web `pages/` 与 mobile `screens/` 一级目录只有 bot / link / markets / messages / portfolio / prediction / settings / strategies / trade 同名；同一用户面一边叫 `funding` 一边叫 `transfer` 等。同名文件里约一半落在不对称的桶。
- mobile `src/ui/` 有 6 个文件 import `@sigla/bot`（`BotAvatar`、`ProviderLogo`、`ChatBubble` 的类型与 `parseChatMarkdown`）。两套组件库按钮词表不同：web `primary / default / secondary / muted / outline / ghost / link / destructive` × `sm / default / lg / xl / icon*`，mobile `accent / up / down / outcomeYes / outcomeNo / surface / ghost / danger / link` × `small / regular / large`。
- 壳内真公式：`apps/web/src/pages/earn/earnOverview.ts`（`calculateEarnOverview`）、`apps/web/src/pages/portfolio/header/PortfolioStakeDialog.tsx`、mobile `PositionTpslSheetView.tsx` 的 ROE 滑块换算、`TwapCard.tsx` 的成交百分比、`outcomeAmountInput.ts` 的按金额加量。两壳 `.times(100)` 非测试 58 处。
- web 没有包体预算闸；`apps/web/src/boot/AppRoot.tsx` 静态 import 十余个 context 包根（含 `@sigla/bot`）。mobile 根布局约 9 层 Provider + 13 个常驻 runtime 组件 + 70 多个静态 `Stack.Screen`，启动耗时未实测。

## 决定

### 1. 两壳共用的非 JSX 逻辑一律进所属 context 的 `headless/`

- 范围：视图模型、表单状态机与校验、事件分类、文案表、两壳相同的派生与格式化组合。壳只留 JSX、平台适配（手势、原生控件、路由、存储、权限）和该壳独有的交互。
- 接口形状（design-it-twice）：
  - 甲 · 描述符上推：context 发布 `MessageDescriptor` 表与「选哪条 + 插值」的纯函数，壳各自 `i18n._()`。两壳各写一遍选择与翻译接线，正是 `0059` 自己预见的漂移点；且 `0323` §5 不准从包根发布常量表与纯函数。
  - 乙（**选**）· 视图模型 hook：context `headless/` 发布 `use<面>Model(input)`，返回已翻译的成句文案、已格式化的值、派生状态与动作回调；描述符、计算与选择规则都是内部实现。壳学一个 hook，测试在 context 内经 `/testing` 门跑。两壳各有一个 `I18nProvider` 适配器，seam 真实存在。
- 公式先进 `domain/calculators/`，hook 只组装（`ARCHITECTURE.md` 派生归读模型）。纯几何这类无领域不变量的函数（如头像几何）也经 `use*` 发布。
- 归属按 context：订单状态文案归 perps / spot / outcome 各自的读模型，策略部署事件归 strategy，bot 相关归 `0327` 重切后的核心或能力 context。跨 context 中立的纯格式化留在 shared-kernel `money` / `number`。
- **闸 `arch:shell-mirror`**：`apps/web/src/**` 与 `apps/mobile/src/**`（含 `apps/mobile/app/**`）出现同 basename 的非测试 `.ts` 文件即红。豁免只给平台适配件（两壳实现本来就不同，如 `lingui.ts`、`queryClient.ts`），脚本内白名单逐条写理由，cap = 20。存量冻结为 baseline，按批次清零后删除 baseline 机制。`.tsx` 不查：渲染器两壳同名是正常的。

### 2. lingui 只准进 context 的 `headless/`

- `@lingui/core/macro` 的 `msg` / `plural` / `select` 与 `@lingui/react` 的 `useLingui` 只准出现在 `contexts/*/src/headless/**`。`domain/` / `application/` / `infrastructure/` 不碰 lingui：它们被 `/server` 门可达，Worker 不渲染 UI 文案；推送文案仍由 `apps/server` 按设备 locale 渲染（`0243` §3 不变）。
- `contexts/bot/src/application/client/keyFailureCopy.ts`（`0243` 的落点）移到所属 context 的 `headless/`（`0327` 之后是 `model-access`），判定仍留 `domain/calculators`。
- 判据：两壳逐字相同的文案归 context；带平台措辞的（tap / click、手势、系统权限、原生控件名）留壳。
- 闸：ESLint `no-restricted-imports` 在 `contexts/*/src/{domain,application,infrastructure}/**` 与 `contexts/*/src/{server,index}.ts` 禁 `@lingui/*`。catalog 怎么收这些串见 `0332`。

### 3. 两壳功能目录树同构

- 桶名不动：web `pages/` 与 mobile `screens/`（各自平台惯用名，`0053` §3 已定对应）、`routes/` 与 `app/`、两边 `platform/`。同构的是桶**以下**的功能树。
- 以谁为准：**两边都不是**。功能目录名的判据依次：① web URL 与 mobile deeplink 共有的第一段路径；② `CONTEXT-MAP.md` / 导航文案里的产品面名；③ 仍不定的列给大佬。理由：以任一壳为准都会把它的历史偶然（web `funding` / mobile `transfer`）固化成规范。
- 两层同构：`pages/<面>/` ↔ `screens/<面>/`，以及两边都有的面下的第二层子目录。只在一壳存在的面（web 的落地页、mobile 的 `dev` / `navigation` 等结构目录）进白名单并写理由。
- **闸 `arch:shell-symmetry`**：按上述两层比对，存量冻结 baseline。`arch:dir-shape` 与 `package-by-feature` 两道闸判据不变（它们管区块根抽屉与兄弟面互引，与跨壳对称正交），只随改名更新路径常量与测试夹具。
- web `platform/{bot,social,strategy,trade,users,vaults}` 这类住在横切桶里的业务目录不在本 ADR 射程内，另案。

### 4. 壳内公式归内核，百分比走格式化门

- 上述壳内公式进各自 context 的 `domain/calculators/`，经视图模型 hook 交给壳（earn 汇总归 portfolio，因为它跨 vaults / staking / lending 读模型；stake 弹窗算式归 staking；TP/SL 滑块换算与 TWAP 进度归 perps；outcome 加量归 outcome）。
- shared-kernel `money/percentDisplay.ts` 加 `formatRatioPercent(ratio, decimals)`：入参是比率，内部 `times(100)` 后同 `formatPercent`。理由：`.times(100)` 是单位换算不是业务算术，58 处各写一遍等于 58 处可能把百分数再乘一次。
- 闸：ESLint `no-restricted-syntax` 在 `apps/{web,mobile}/src/**` 拦 `.times(100)` / `.multipliedBy(100)` / `.div(100)` 与数字字面量 `* 100`，提示改用 `formatRatioPercent` 或 calculator。存量冻结 baseline。

### 5. 组件库：各自实现，词表与类型契约共用

- 保留两套实现（web shadcn + Radix，mobile 自建原语）。按钮的 variant / size 词表收成语义词表，类型放 `packages/design-tokens`（`ButtonVariant` / `ButtonSize`），两壳实现 `satisfies Record<ButtonVariant, …>`。语义词表：`primary`、`secondary`、`outline`、`ghost`、`link`、`destructive`、`buy`、`sell`、`outcomeYes`、`outcomeNo`；尺寸 `small`、`regular`、`large`（web 的 `xl` 与 `icon*` 改由 `iconOnly` 布尔与 `large` 表达，高度各壳按平台取值）。web 现有的 `default`（反相白底）与 `muted` 并入 `secondary` 还是保留，由设计稿定（设计稿归大佬，见 Consequences）。
- `apps/mobile/src/ui/**` 不 import 任何 `@sigla/<context>`：`BotAvatar`、`ProviderLogo`、`ChatBubble` 这类带业务类型的件搬到 `screens/bot/`（或其所属功能目录），`ui/` 里只留按 props 渲染的通用原语。闸：mobile ESLint `no-restricted-imports` 在 `src/ui/**` 禁 `@sigla/*`，放行 `@sigla/design-tokens` 与 `@sigla/shared-kernel`。

### 6. 包体预算与启动

- web：`pnpm build:web` 产物上跑 `arch:bundle-budget` 探针，读 Vite manifest 算交易首屏（`/trade` 路由入口 + 其静态依赖闭包）的 gzip JS 体积，超出 `tooling/bundle-budget.json` 记录值 3% 即红；另断言首屏闭包里不出现 bot 线程模块（`contexts/bot/src/**/thread/**` 及 `0327` 之后核心的线程模块）。预算值随有意变更在同一 PR 里更新，PR 描述写理由。bot runtime 的绑定改成 bot 面首次进入时懒加载。
- mobile：先用 `tooling/mobile-performance` 在设备档实测冷启动到首屏可交互的耗时与根布局常驻组件的挂载成本，再把只服务某个面的 runtime 组件与 Provider 挪到该面的布局或按需挂载。验收看实测前后对比，不预设数字。

### 7. 批次与前提

- 先扩：闸开闸（baseline）、i18n 单一源 catalog（`0332`）、组件库契约与 mobile `ui/` 去业务依赖、包体预算、启动实测。
- 按功能域分批迁：每批同时做该域的镜像下沉、目录同构改名、公式与百分比收口，清掉该域的三份 baseline。每批开工前提：`0332` 落地（否则把文案从壳搬进 context 要在两份 catalog 里各搬一次）、SIG-104 `done`（包根门开闸，新导出不进 baseline）、该域 context 的包根收窄子票（SIG-109 至 SIG-113）`done`。
- bot 批最后：前提是 SIG-51 把能力 context 的客户端代码搬完（`0327` §7「搬 `.` 门导出」各批）。
- 再收：baseline 归零，删 baseline 机制，活文档（两壳 `AGENTS.md`、`ARCHITECTURE.md`）写入现行规则。

## Considered Options

- **两壳共享渲染（RN Web / 跨端组件库）**：一份 JSX 跑两壳。被 `0035` / `0049` / `0198` 一路否决的方向，web 是桌面交易终端、mobile 是 iOS 原生控件，交互形状不同；本 ADR 只收敛非 JSX 部分。
- **抽一个 `packages/shell-shared` 放两壳共用逻辑**：落点比 context 近，但它会变成没有领域归属的杂物包，`packages/` 判据是「无领域不变量」，而这些视图模型恰恰带领域规则。否决。
- **只加闸不迁存量**：闸挡住新增，存量 61 对仍各改各的。否决，按批清零。
- **以 web 目录树为准**：改名量最小，但把 web 的历史命名固化成规范。否决，见 §3。

## Consequences

- 两壳 `AGENTS.md`、`ARCHITECTURE.md`、`docs/agents/` 的现行规则由收尾子票写入，并补本 ADR 的 `codified_in`。
- 按钮词表改动牵动设计稿 canvas 上 web 组件库与 Mobile kit（`0228-component-library-in-design-web-generated-from-uikit-mobile-kit-as-ios27-spec`）：设计稿改动归大佬，代码侧契约不等 canvas，canvas 同步列给大佬。
- 交易域批次改动 TP/SL、TWAP、outcome 下单数字框与订单状态展示，属签名活路径邻域：web 与 mobile 各自 testnet QA 跑通方可上生产。
- 被修订 ADR 的 `amended_by` 由 SIG-54 的 frontmatter 补齐子票按本文 `amends` 回填（被修订的几份还没有 frontmatter）。
