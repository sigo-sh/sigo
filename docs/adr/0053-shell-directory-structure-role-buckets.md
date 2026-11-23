---
status: accepted
date: 2026-07-02
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree
codified_in: []
---

# 壳目录约定：web 职责五桶 + mobile screens 域制（ADR-0049 后的壳内秩序）

## Status

accepted（2026-07-02 架构会话定案，同日全量落地）。落地 commit：web 重排 / mobile 重排 / 本文档三连。**不改动业务逻辑**——纯物理重排 + import 重写 + 配置/文档同步。

## 背景

[ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md) 把全部渲染器 JSX 从 `contexts/*` 收回两壳后，壳的身份从「薄壳」变为「**装配 + 渲染主场**」（重排前 web ~23.5k loc / mobile ~7.6k loc），但两壳目录结构仍是薄壳时代设计，实测积累了结构性混乱：

- **web**：`src/app/` 14 个区块平坦混装**页面装配**（trade/portfolio/vaults）与**壳级服务**（i18n/routing/wallet/observability），且至少 **6 种内部组织模式并存**（vaults 17 文件全平铺 vs portfolio 分域 vs settings 四件套 vs account 深嵌套）；`common/`/`utils/`/`state/` 各剩 1 文件成遗留抽屉；测试 `__tests__/` 与 colocate 双轨。
- **mobile**：**4 套归属模式并存**——trade 子件在 `screens/trade/`、portfolio 子件却在 `components/portfolio/`、market-picker 在 src 根、横切纯函数平铺 src 根；金额格式化分裂两处（`format/` vs `components/account/usd.ts`）；11 个 formSheet 路由厚达 26~124 行（含数据装配 + 真签提交），明文偏离 [ADR-0036](./0036-mobile-routing-expo-router-tabs-and-store-driven-active-market.md)「route 薄 wrapper」规定（成因 = [ADR-0047](./0047-mobile-trade-form-sheets-native-formsheet-routes.md) 原生 formSheet 迫使装配上移，但上移进 route 文件而非容器组件）。

ADR-0049 只规定「JSX 落壳、mirror feature 分组、test colocate」，**没有规定壳内目录怎么分**——本 ADR 补上这一层，让「新代码落哪」有唯一判据。

## 决策

### 1. web 壳：`src/` 职责五桶

```
apps/web/src/
├── routes/        # TanStack 文件路由（唯一入口；X.tsx 只放 server-safe head/loader，X.lazy.tsx 纯 re-export）
├── boot/          # 根装配：AppRoot / router / queryClient（启动期一次性接线）
├── pages/         # 页面装配 + 渲染区块（trade/ portfolio/ vaults/ funding/ settings/）——判据：有路由指向它
├── layout/        # 全局 chrome（Header / Nav / AppAuthProviders）
├── account/       # 跨页身份门控（signer/门控 hook + Enable Trading 编排 + AccountPopover）——壳侧 Supplier，镜像 contexts/account 地位
├── platform/      # 壳级服务（i18n/ routing/ wallet/ observability/ theme/ shell/）——判据：与任何页面无关的横切基础设施
└── locales/ assets/ style/ types/   # 非代码资产 / .d.ts 垫片
```

**区块内部约定**：页面根组件 `<Xxx>Page.tsx`；大区块按域分子目录（模板 `pages/trade/`，16 域）；**测试一律 colocate**（禁新建 `__tests__/`）；barrel `index.ts` **只给被跨区块消费的区块**（`account/`、`pages/funding/`），其余直引文件；**页面区块之间禁互引**——跨页共享走 `account/`/`platform/` 或 `@sigla/*` 包。

### 2. mobile 壳：screens 域制 + platform 桶 + 薄路由铁律

```
apps/mobile/
├── app/           # Expo Router 文件路由——只准薄 wrapper（≤10 行，只 re-export）
└── src/
    ├── screens/   # 唯一业务 UI 归属：trade/ portfolio/ markets/ earn/ account/ transfer/
    │              # 每域 = 屏本体 + 该域全部子组件/Sheet/hook + *Route.tsx 容器；根只留跨域占位
    ├── ui/        # 自建视觉原语层（ADR-0035，不动）
    ├── platform/  # 壳级横切：auth/ i18n/ deeplink/ format/ theme/ market-picker/
    └── types/
```

**🔒 薄路由铁律**（重申 ADR-0036 并给 ADR-0047 场景解法）：route 文件禁写数据装配/业务提交。formSheet 路由的装配 + 提交 wiring 写进 `src/screens/<域>/XxxRoute.tsx` **容器组件**，route 文件一行 `export { XxxRoute as default } from ...`。模板：`app/position-close.tsx` → `src/screens/trade/PositionCloseRoute.tsx`。

**归属判据**：某域专用 → `screens/<域>/`；跨屏横切（root 挂载 Provider / 纯函数格式化 / 身份）→ `platform/`；纯视觉零业务 → `ui/`。金额格式化统一 `platform/format/`，禁开第二处。

### 3. 两壳概念对称

web `pages/` ≈ mobile `screens/`（页面/屏 = 装配+渲染单元）；web `platform/` ≈ mobile `platform/`（壳级横切）；web `routes/` ≈ mobile `app/`（薄路由入口）。跨壳工作时同一套心智模型。

### 4. 刻意不做

- **不按 context 1:1 分壳目录**：交易页横跨 perps/spot/outcome 三个 context（ADR-0026 统一 surface），壳按**用户可达面**分桶、内核按 context 分包，两轴天然不同。
- **web `shortenAddress` 本次不下沉 `@sigla/utils`**：动包出口越出纯重排边界，留 follow-up。
- **不改写历史 ADR/spec 正文**：见下「路径追溯」。

## 路径追溯（历史文档读者须知）

本 ADR 之前的 ADR / spec / FINDINGS 中出现的旧壳路径，按下表换算，**历史文档不逐一改写**（正文头部加一行注记指向本 ADR）：

| 旧 | 新 |
|---|---|
| `apps/web/src/app/{trade,portfolio,vaults,funding,settings}/` | `apps/web/src/pages/{…}/` |
| `apps/web/src/app/{i18n,routing,wallet,observability,shell}/` | `apps/web/src/platform/{…}/` |
| `apps/web/src/app/state/theme.ts` | `apps/web/src/platform/theme/theme.ts` |
| `apps/web/src/app/{layout,account}/` | `apps/web/src/{layout,account}/` |
| `apps/web/src/{AppRoot.tsx,router.tsx,common/queryClient.ts}` | `apps/web/src/boot/` |
| `apps/mobile/src/{auth,i18n,deeplink,format,theme,market-picker}/` | `apps/mobile/src/platform/{…}/` |
| `apps/mobile/src/components/portfolio/` | `apps/mobile/src/screens/portfolio/` |
| `apps/mobile/src/components/auth/` | `apps/mobile/src/screens/account/` |
| `apps/mobile/src/components/account/usd.ts` | `apps/mobile/src/platform/format/usd.ts` |

## Consequences

- 新代码落点唯一化：先问「哪一桶」，判据写死在各壳 AGENTS.md 目录表。
- mobile 11 个 formSheet 路由恢复薄 wrapper，ADR-0036 规定与现实重新一致；容器模式给后续 formSheet 一个可抄模板。
- 工具链牵连（已同步）：web vite `tanstackStart({ router: { entry: "boot/router.tsx" } })`、knip entry、`scripts/i18n-catalog-coverage.mjs` 硬编码路径、mobile `lingui.config.ts` catalogs path、两壳 `i18n:extract` 重生成 .po 引用行。
- **深度约束**：web `platform/i18n/lingui.ts` 的两个 `import.meta.glob` 依赖「i18n 目录在 `src/` 第 2 级」——再挪深度必须同步改 glob，否则 locale 静默回退（ADR-0048 风险面）。
- in-flight 分支落地时旧路径文件需手动 `git mv` 归位（同 features→contexts 改名先例）。
