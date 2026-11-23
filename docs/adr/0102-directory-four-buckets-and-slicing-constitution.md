---
status: accepted
date: 2026-08-18
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0323-trading-kernel-platform-runtime-trading-signer-single-source-and-root-gate
  - 0327-bot-agent-layering-capability-contexts-and-composition-root
codified_in: []
---

# ADR-0102: 目录结构目标态——四桶 monorepo 与切片宪法

- 状态：Accepted（2026-08-18 定稿；各批落地由迁移 spec 承载）
- 日期：2026-08-18
- 决策者：founder / 全仓
- 关联 wayfinder：[SIGLA-104 目录结构重整地图](https://linear.app/forsigner/issue/SIGLA-104)（七张决策票的 resolution comment 是本 ADR 每条决策的一等出处：SIGLA-105/106 普查、107 packages、108 context 切片、109 web 壳、110 mobile/server、111 批次切分）
- 关联 ADR：[0007](./0007-sigla-bounded-context-monorepo-architecture.md)/[0009](./0009-downstream-client-tactical-ddd.md)/[0010](./0010-app-as-thin-shell.md)（三桶与战术 DDD 公理——本 ADR 在公理**之内**优化，不重审）、[0049](./0049-pure-headless-kernel-jsx-in-shells.md)（JSX 归壳）、[0053](./0053-shell-directory-structure-role-buckets.md)（壳五桶——本 ADR 重述并扩展，不推翻）、[0094](./0094-locale-single-declarative-registry.md)（i18n-locales 保留独立微包的理由）
- 配套 spec：[`docs/specs/2026-08-18-dir-restructure-migration-spec.md`](../specs/2026-08-18-dir-restructure-migration-spec.md)（八批迁移，执行判据）

## 背景

目录结构自 ADR-0053 后近两月未整体重审，实测漂移（SIGLA-105 普查）：CLAUDE.md 列 7 包实有 11、`prediction`（328 src 文件，全仓最大 context）不入宪法名单、`@sigla/utils` 只剩单一消费者、perps `package.json` 挂着三条零 import 的幽灵依赖、prediction `domain/` 根约 75 文件平铺、`apps/web/src/account` 混装可下沉 hook 与壳级接线。同时（SIGLA-106 闸普查）三份大 baseline 当前**零存量**——重整处在零成本窗口期。

判官排序（SIGLA-104 grilling 定）：**agent 寻路优先**——目录名即语义、落点可推断、闸可机检；人类上手次之。指令层对目录规则的实测合规率是 0/53（ADR-0053 后 `pages/prediction` 平铺事故），因此本 ADR 的每条硬规都必须配机检闸，写入即报错，否则不立规。

## 决策

### 1. 顶层四桶（原三桶 + `tooling/`）

```
sigla/
├── apps/        # 可部署壳 ×3（web / mobile / server）
├── contexts/    # 业务 bounded context ×9
├── packages/    # 横向产品/技术包（产物会 import 的代码）
└── tooling/     # 开发/CI 器材（typescript-config / vitest-config / eslint-rules / test-evidence）
```

分桶判据升级为：**apps/contexts/packages 全是「产物会 import 的代码」；tooling/ 是「只服务开发/CI 的器材」**。`eslint-rules/` 从根目录收编为 workspace 包；`scripts/` 留根（胶水，不是包）。包名 `@sigla/*` 不变，消费者 `package.json` 零改动。

### 2. packages/ 目标态 7 包

`shared-kernel · uikit · widgets · charting-library · i18n-locales · asset-branding · trade-settings`

> 2026-09-24 增员 `market-selector`（[ADR-0142](./0142-market-selector-package-and-asset-class-facets.md)，SIGLA-849）：交易对选择器语义从 `trade-settings` 迁出独立成包。判据同上——两壳消费、无领域不变量（资产类别等判定留在 `contexts/perps`），workspace 依赖上限是 `shared-kernel`，不 import 任何 context（`eslint.config.mjs` 12c 块钉死）。

- **`@sigla/utils` 解散进 `apps/web`**：仅剩单一消费者，「横向复用」判据不再满足（SIGLA-107）。
- **`asset-branding` / `trade-settings` 保留**：均 ≥2 壳消费、语义清晰。
- **横向包可带 `/web` JSX 门**（trade-settings 模式）由 CONTEXT-MAP 脚注升格为正式规则：横向包的平台中立核走 `.` 门，web 专属 JSX 走 `/web` 门，判据 = 该包被非-web 壳消费的部分必须完全不经 `/web` 门可用。
- **uikit 通配深路径导出面（`./ui/*` 等）为「跨包只走 index」铁律的明载例外**：UI 原语包豁免，理由 = shadcn 惯例 + 单 barrel 会拖全量 Radix（tree-shaking / dev 冷启动）。豁免仅此一包，扩员需修此 ADR。
- perps `package.json` 三条幽灵依赖（uikit/widgets/trade-settings，src 零 import）删除。

### 3. context 内部宪法（SIGLA-108）

- **顶级切片维持「层优先」四层**：`domain/ application/ infrastructure/ headless/`。React-free 闸的 glob 直接钉在层名上，公理可机检；翻成子域优先 = 闸盲面最大、收益存疑，否决。
- **二级分桶轴**：
  - `domain/` 按**战术类型**：`entities/ value-objects/ calculators/`（对齐 ADR-0009 词汇）；
  - `application/` / `infrastructure/` 按**子域或 API 面**（perps `order/ position/ margin/`、prediction `gamma/ clob/` 即范式）；
  - `headless/` 固定三桶：`hooks/ stores/ providers/`。
- **层根直挂文件 ≤10 硬规**（index/门文件豁免），超限必须入二级桶；arch:dir-shape 同型闸机检。规则只钉层根，二级桶不设限。
- **门文件统一**：`src/index.ts`（`.`）+ `src/server.ts`（`/server`）+ `src/testing.ts`（`/testing`）。

### 4. 壳宪法（重述并扩展 ADR-0053，SIGLA-109/110）

- **web `routes/` 与 `pages/` 分工重申**：routes = 框架强制薄路由入口（`X.tsx` 只放 server-safe route lifecycle；`X.lazy.tsx` 只把 imported page component 接到本文件直接声明的 `createLazyFileRoute`，因为 TanStack 生成器不追踪 `Route` re-export），pages = 页面装配 + 渲染。
- **`src/account` 桶保留**（壳侧 Supplier），但其中 8 个零 JSX 零 Privy 的纯 hook（useMasterAddress/useTradingGate/useTradingSigner/useEnableTrading 等）**下沉 `contexts/account` headless**，两壳共享；useTradingSigner 与内核同名实现先核并归一。
- **三单元对称表**：web `pages/` ≈ mobile `screens/`（装配+渲染）；`platform/` 三壳同名同义（壳级横切）；web `routes/` ≈ mobile `app/` ≈ server `routes/`（薄入口）。
- **薄路由铁律机检化**（两壳）：mobile `app/**` ≤10 行且唯一 default re-export；web `routes/**` 非 lazy 文件只放 server-safe route lifecycle、lazy 文件只做 imported page component → `createLazyFileRoute` 直连。依据：同型漂移历史真发生过（ADR-0047 期 11 个 formSheet 路由胀至 26~124 行）。
- **server 判据**：routes = 薄 handler，业务只走 `@sigla/*/server` 门；middleware/platform 现状即范式，零迁移。
- **mobile `ui/` 桶**为合法平台差异（对位 web 的 `packages/uikit`）。

### 5. 存量债一并清偿（大佬授权「不留债」）

web `pages/trade`（182 文件）、`portfolio/`、mobile `screens/trade`（37 文件）的 package-by-feature 收编**全部纳入迁移 spec 必做批次**；121 条 eslint-baseline + arch-dir-shape baseline 清零写入交付定义。`trading-write-entry-audit` 的 45 条精确路径注册表本身按债清偿——改写为 arch-scopes 派生，数字断言保留、闸语义不减。

### 6. 迁移原则（SIGLA-111，细节在配套 spec）

八批、每批独立 PR 全闸绿 develop 可发；**闸改造先于大移动、hook 下沉先于重排**；**禁临时 re-export / 双门并存，批内原子**；不建 codemod；每批验证钢印 = `git diff -M --stat` 全 rename + 测试断言零改动 + 两壳 `i18n:extract` 重生 `.po` + 全仓 `pnpm typecheck` 绿。

## 刻意不做

- 架构公理重审（context 边界、三铁律、内核/壳分离）——出范围。
- mobile/server 重写级大改（换框架、重写屏）。
- 文档体系重构立项——文档只随各批交付更新（含 prediction 纳宪、包清单重写、`ls features` 化石清除、`hl-acl` 子路径措辞归一）。

## Consequences

- agent 落点判据全部闸化：四桶判据、层根 ≤10、薄路由、兄弟面禁互引、单层阈值——「新代码落哪」不再依赖指令层记忆。
- 桶级**新增**（tooling/）需同步 harness 桶名白名单 4 处（SIGLA-106 点名）；新增不致盲，但漏改会让探针空转——B1 批内完成并验捕获率。
- eslint / arch-dir-shape / context-layer-root 三份目录重整 baseline 已清零；原棘轮闸保留，另由 `pnpm arch:zero-baselines` 永久断言空集。
- 历史文档中的旧路径不逐一改写，按下表换算。

## 路径追溯（历史文档读者须知）

本 ADR 落地前的 ADR / spec / FINDINGS 中出现的旧路径，按下表换算；表内 `{file}` 表示原文件名保持不变：

| 旧 | 新 |
|---|---|
| `packages/{typescript-config,vitest-config,test-evidence}/` | `tooling/{…}/` |
| `eslint-rules/` | `tooling/eslint-rules/` |
| `packages/utils/src/useDevice.ts` | `apps/web/src/platform/device/useDevice.ts` |
| `packages/utils/src/errorMessage{,.test}.ts` | `apps/web/src/platform/shell/errorMessage{,.test}.ts` |
| `apps/web/src/account/{useMasterAddress,useTradingGate,useTradingSigner,useEnableTrading,useEnableTradingExplainer}*` | `contexts/account/src/headless/hooks/{…}*` |
| `apps/web/src/account/{TradingWriteIntentProvider,tradingWriteIntentContext}*` | `contexts/account/src/headless/providers/{…}*` |
| `contexts/perps/src/domain/order/{calculator}.ts` | `contexts/perps/src/domain/calculators/{calculator}.ts` |
| `contexts/perps/src/domain/order/OrderSession.ts` | `contexts/perps/src/domain/entities/OrderSession.ts` |
| `contexts/perps/src/domain/{account/AccountDto,AssetCtx}.ts` | `contexts/perps/src/domain/entities/{AccountDto,AssetCtx}.ts` |
| `contexts/perps/src/domain/{account/AccountAbstraction,order/orderDraftTypes,order/orderIntent}.ts` | `contexts/perps/src/domain/value-objects/{AccountAbstraction,orderDraftTypes,orderIntent}.ts` |
| `contexts/perps/src/testing/index.ts` | `contexts/perps/src/testing.ts` |
| `contexts/prediction/src/domain/{file}.ts` | `contexts/prediction/src/domain/{entities,value-objects,calculators}/{file}.ts`（按战术类型） |
| `contexts/prediction/src/domain/{holderBadges,positionsSummary,tradingGate}.ts` | `contexts/prediction/src/application/{…}.ts` |
| `apps/web/src/pages/trade/positions/{file}` | `apps/web/src/pages/trade/positions/{close,coin-navigation,margin,tpsl}/{file}`（按能力面） |
| `apps/web/src/pages/portfolio/{cards,dialogs}/{file}` | `apps/web/src/pages/portfolio/{overview,activity}/{file}`（按能力面） |
| `apps/web/src/pages/portfolio/{fixtures.tsx,format.ts}` | `apps/web/src/pages/portfolio/overview/{…}` |
| `apps/mobile/src/screens/{BotScreen,OverlayScreen}.tsx` | `apps/mobile/src/screens/{bot/BotScreen,more/OverlayScreen}.tsx` |
| `apps/mobile/src/screens/trade/{MarketHeader,OrderBookPanel,useSecondTick,order-book/*}` | `apps/mobile/src/screens/trade/market-data/{…}` |
| `apps/mobile/src/screens/trade/{OrderForm,OrderActions,ConfirmSheet,OrderConfirmSheet,OrderNumField,ScaleRangeInput,TriggerPriceInput,TwapDurationInput,Leverage*,MarginMode*,OrderType*,OrderUnitSheet,UnitSheet,useOrderEstimate,orderTypeLabels}*` | `apps/mobile/src/screens/trade/order-form/{…}`（输入归 `inputs/`，设置归 `settings/`） |
| `apps/mobile/src/screens/trade/{PositionsOrdersPanel,Close*,PositionClose*,MarginAdjustSheet,PositionMarginAdjustSheet,PositionReverseSheet,ReverseSheet,PositionTpsl*,RoeSlider}*` | `apps/mobile/src/screens/trade/positions/{…}`（按 close / margin / reverse / tpsl 分面） |
| `apps/mobile/src/screens/trade/feedback/toastContext.ts` | `apps/mobile/src/screens/trade/toastContext.ts`（跨 feedback / order-form 的共同契约上提） |
