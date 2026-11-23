# Portfolio 页面复刻设计

## 背景

本轮要把设计稿中的桌面 Portfolio 页面落到 Sigla Web。设计稿来源为本地页面 `http://127.0.0.1:7010/Hyperliquid%20Terminal%20(standalone).html` 的 PC Portfolio 视图；目标应用入口为 `http://localhost:7002/en-US/trade/ETH` 所属的 Sigla Web。

Portfolio 在本仓库里是纯读投影 / Conformist 视图。它消费各产品 context 的 published 读模型做聚合，不拥有 Perps / Spot / Vaults 的写模型或领域不变量。

## 已确认决策

1. **页面形态**：采用单页 `/portfolio`，下钻通过页面内 tab / modal 完成；不新建 `/portfolio/perpetuals`、`/portfolio/spot` 这类独立产品账户子页面。
2. **交付分期**：第一轮以样式和前端交互完整复刻为验收重心。已有 published hooks 能接就接；缺失的数据先经 Portfolio read adapter / fixture 占位，后续逐项替换为真实 HL 读接口。
3. **Shell 范围**：只在 Portfolio 页面局部复刻设计稿级深色 top nav，不全局改现有 Trade / Vaults 顶栏。
4. **设备范围**：本轮桌面 PC 版完整复刻；窄屏保证不崩、不重叠。移动端专属 Portfolio 交互另起一轮。
5. **品牌**：保留 Sigla 品牌，不把页面标成 Hyperliquid；视觉结构和交互可对齐 HL 风格。
6. **组件落点**：Portfolio Web UI 放在 `features/portfolio/src/ui`，通过 `@sigla/portfolio/web` 导出；`apps/web` 路由只做 URL、locale、全局 dialog 事件和导航装配。
7. **操作按钮**：`Deposit` / `Withdraw` 接现有全局弹窗；`Stake` 可跳到 `/vaults` 或 staking 入口占位；`Perps · Spot`、`EVM · Core`、`Account Type`、`Send`、`Transfer` 先打开设计稿风格轻量 modal / sheet，不触发未 QA 的链上写路径。
8. **i18n**：纳入 Lingui + per-context catalog。英文文案对齐设计稿，中文给出可读翻译；不硬编码单一英文页面。
9. **旧路径兼容**：旧 `/portfolio/overview`、`/portfolio/perpetuals`、`/portfolio/spot` 来自旧 Web 时代的总览 + 产品子页结构，不复活旧页面；仅做 redirect 到新的单页 Portfolio，并尽量映射初始 tab。

## 目标

- 复刻 Portfolio 首屏：标题、操作条、14D Volume、Fees、Account Health、Performance / Equity Breakdown、Account Value 图表。
- 复刻 Portfolio 下钻视图：Balances、Positions、Open Orders、TWAP、Trade History、Funding History、Order History、Interest、Deposits & Withdrawals。
- 复刻交互：tab 切换、图表 metric / range 切换、Performance / Fees 下拉、Filter、Hide small balances、Volume modal、Fee Schedule modal、轻量动作 modal / sheet。
- 保持 Portfolio 的纯读投影边界：不重解码其他 context 的 WS 数据，不在 Portfolio 新增交易写路径。

## 非目标

- 不在本轮接通全部真实 HL 数据。
- 不重皮肤全站 Header、Trade 页面或 Vaults 页面。
- 不实现链上写操作、转账、账户类型切换、staking 写路径。
- 不把移动端 `screen-portfolio.jsx` 作为本轮同等验收范围。

## HL 数据接入参考

真实接入阶段必须以 HL 官方文档为准，当前确认的读接口方向：

- 总入口：[Info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)
- Perps 账户、funding、ledger：[Perpetuals](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals)
- Spot 余额：[Spot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot)

候选 `info` 类型包括 `portfolio`、`userFees`、`spotClearinghouseState`、`frontendOpenOrders`、`userFillsByTime`、`historicalOrders`、`userTwapSliceFills`、`userFunding`、`userNonFundingLedgerUpdates`、`userVaultEquities`。字段映射落地前需要逐个对照官方响应 schema，不凭设计稿 fixture 或第三方经验推断。

## 实现草图

- `features/portfolio/src/domain`：保留 `aggregatePortfolio`；新增必要的纯格式化 / read-model 类型时，金融值用 BigNumber / `safeBN`。
- `features/portfolio/src/ui`：实现 `PortfolioPage`、局部 top nav、analytics panels、chart card、activity tabs、modals / sheets。
- `features/portfolio/src/i18n` 与 locales：按 ADR-0012 建 Portfolio 自有 catalog。
- `features/portfolio/src/web.ts`：导出 Web UI。
- `apps/web/src/routes/$locale/portfolio.tsx`：SEO/head 元信息。
- `apps/web/src/routes/$locale/portfolio.lazy.tsx`：薄路由，渲染 `PortfolioPage` 并桥接 Deposit / Withdraw 全局事件。
- `apps/web/src/routes/$locale/portfolio/overview.tsx`、`perpetuals.tsx`、`spot.tsx` 或等价 TanStack 文件路由：兼容旧路径 redirect。
- `apps/web/src/app/layout/components/Header.tsx`：只新增 Portfolio 导航入口；不改变 Trade / Vaults 现有视觉。

## 验证

- `pnpm --filter @sigla/portfolio check-types`
- `pnpm --filter @sigla/portfolio lint`
- `pnpm --filter web check-types`
- `pnpm react-doctor --scope changed`
- Playwright 截图对比：`/en-US/portfolio` 桌面 1440px，至少覆盖默认页、Volume modal、Fee Schedule modal、各主要 tab、窄屏布局。
