# 永续合约 V2 单页裁剪

> **状态**：completed
> **完成日期**：2026-05-26（记录归档于 2026-05-28）
> **来源**：本文档由 `CONTEXT.md` 末尾「本次任务」段落整体迁移而来。CONTEXT.md 保留为永久 glossary（设计意图 / Language / Example dialogue）。
> **领域语言**：依旧以 `CONTEXT.md` 为准（合约交易单页 / V2 配套页 / 保留依赖能力 / 迁出依赖能力 / 删除页面能力 等）。

## 目标

将 `apps/web` 简化为只保留 **永续合约 V2 相关功能**：合约交易单页 + V2 配套页（子账户管理 V2、API 管理 V2）。默认入口 `/zh-CN/perpetuals/ETHUSDC`；保留完整交易页功能、V2 配套页与必要的钱包/账户/资产链路，删除其它所有页面能力以及它们独占的应用级依赖。

## 范围

- 路由层：保留合约页路由 + V2 配套路由（`/account/v2`、`/keyManagement/v2`）；根路径与未知路径都重定向到默认交易入口；删除所有其它页面路由（含维护模式、404、deeplink 私有保护等）。
- App / Provider：只保留 Perpetuals 公共 / 私有 WS Provider 与 perpetuals 错误兜底；删除 Futures / Spot WS Provider，去掉 Solana Privy 连接器。
- Layout：保留 `Header（logo + 合约V2 beta + 充值 + 语言 + 设置 + 钱包账户下拉，下拉含「子账户管理 / API 管理 / 导出 Privy 钱包」入口）+ TradingFooter + ContractMarquee`；全局挂载 `MpcConnect / MpcHandler / MpcConnectUpdater + WalletConnectDialog + Deposit/Withdraw/InternalTransfer Dialog`。
- 依赖迁移：所有「保留依赖能力」从待删页面（spot / portfolio / keyManagement / vault / prediction 等）迁到 `modules/perpetuals/**`、`modules/unified-asset/**`、`apps/web/src/constants/spotStorage.ts`。
- 站内跳出入口：position tabs 的 View-All、`useTableColumnsV2` 的 spot link、`WithdrawSuccessGuideDialog` 的 portfolio 跳转、资金费率历史入口全部移除或返回 `null`。
- 应用级依赖：从 `apps/web/package.json` 移除 Solana / Metaplex / Polymarket / `@sigla/explorer` / `@sigla/prediction` / `@sigla-fe/threejs-animation` / `react-use-zendesk` 等仅服务已删页面的依赖。

## 保留清单

- 合约交易单页（`modules/perpetuals/**`）：完整交易体验、行情、K 线、盘口、下单、仓位、订单、合约切换、账户区、辅助弹窗。
- V2 配套页：
  - 子账户管理 V2：`modules/account/pages/Account.tsx`（仅 V2 分支）、`modules/account/pages/transfer-account-v2.tsx`、`modules/account/components/AccountBanner.tsx`、`modules/account/components/AccountManagementPanelV2.tsx`、`modules/account/components/SubAccountTransferV2/**`、`modules/account/hooks/subaccountV2.tsx`。
  - API 管理 V2：`modules/keyManagement/**`（仅 V2 组件，含 `pages/KeyManagement.tsx`、`api/apiCredential.api.ts`、`hooks/useSign.ts`、`components/{KeyManagementV2, AddApi, AddApiDialog, ApiDetail, CheckCapyDialog, CheckDetailDialog, CheckIpDialog, CheckKeyDialogV2, DeleteApiDialog, UpdateSigners}`）。`apiSigner` 复用 `modules/perpetuals/api/apiSigner.api.ts`。
  - 路由：`/account/v2`、`/keyManagement/v2`。
- 钱包登录链路：`modules/layout` 中 `MyPrivyProvider`、`MpcConnect/Handler/Updater`、`WalletConnectDialog`、`ConnectButton`、`HeaderDropDown`、`Logout`。
- 资产链路：`modules/unified-asset/**`（deposit / withdraw / internal-transfer），通过 `CustomEvents` 在 Header 触发。
- 账户基础设施：`modules/account/hooks`、`modules/account/dialogs`、`modules/account/services`、`modules/account/components`（withdraw 密码、邮箱验证等 perpetuals 依赖）。
- 全局基础：`common/**`、`stores/**`（含 spot order/settings，使用迁出后的 `constants/spotStorage.ts`）、i18n、`packages/trade-core`、`packages/websocket-client`、`@sigla-fe/uikit`。
- Layout 外壳：`layout.tsx`、`Header.tsx`、`TradingFooter.tsx`、`ContractMarquee.tsx`、`MarqueenSetting.tsx`、`GlobalLayoutModule.tsx`、`Bootstrap.tsx`、`UserUpdater.jsx`。

## 删除清单

- 页面模块（`apps/web/src/modules/` 下整目录）：`404.tsx`、`NFT`、`activity`、`appPrivy`、`dashboard`、`demo`、`faucet`、`form`、`funding-rate-history`、`keyManagement`、`kline`、`kline-v2`、`leaderboard`、`liquidity-rewards`、`maintenance`、`messenger`、`mica-whitepaper`、`points`、`portfolio`、`prediction`、`referral`、`rewards`、`spot`、`trade`、`vault`、`vip`、`website`、`xp`。
- Account V1 子集：`AccountManagementPanel.tsx`（V1）、`transfer-account.tsx`（V1）、`DialogTransferAccountOut.tsx`（V1）、`DialogTransferOut.jsx`（V1）。V2 部分按上方保留清单还原。
- `modules/{account,keyManagement}/index.tsx`：旧版 module self-register 模式，已被 `routes/routes.tsx` 静态路由取代。
- 路由 / Provider：`routes/Private.tsx`、`routes/RouteGuard.tsx`、`routes/maintenanceRoutes.tsx`、`providers/FuturesPublic|Private`、`providers/SpotPublic|Private`。
- Layout 子组件：旧 `Header.tsx` 子模块（`Settings`、`MarqueenSetting`、`VipUpgradeDialog`、`WalletConnect`、`WsStatusToaster` 等）、`NoviceGuide.tsx`、`DevnetTradingCompetition.tsx`、`TipWithDialog.tsx`、`components/ZendeskLauncher.tsx`、`constants/header.setting.tsx`。
- 全局 hooks / utils：`hooks/usePollingGetAccountsAvailableInfo.ts`、`useUpdateAccountsAvailableInfo.ts`、`useReversePosition.ts`、`useTableColumns.tsx`、`TrailingStopTriggerPriceRawCell.tsx`、`useAutoBindReferral.ts`、`utils/formula.ts`。
- 测试：`apps/web/tests/spot-max-order-qty.test.js`（引用已删 spot hook）。
- 应用级依赖：上述「范围 / 应用级依赖」中列出的包及其 lockfile 条目。

## 迁出依赖能力（新增 / 改名文件）

- `modules/perpetuals/api/spot.api.ts`（spot 元信息 + K 线，供 TradingView 对比图）
- `modules/perpetuals/api/apiSigner.api.ts`
- `modules/perpetuals/components/tradingview/data/spotKline.ts`、`spotRealtime.ts`
- `modules/perpetuals/constants/account.ts`、`modules/perpetuals/hooks/useSubAccountV2.ts`、`modules/perpetuals/utils/account.ts`
- `modules/unified-asset/utils/errorMap.ts`、`modules/unified-asset/utils/formatAssetError.ts`
- `apps/web/src/constants/spotStorage.ts`（由 `modules/spot/constants/storage.ts` 迁名）

## 验证

- `pnpm -F web build`：通过
- `pnpm -F web test`：24 files / 256 tests 全过
- `pnpm -F web check-types`：仍失败，但失败点位于仓库既有的 TS project references（`apps/prediction`、`packages/trade-core`、`packages/websocket-client`、`tsconfig`），与本次简化无关。

## 规模

`1212 files changed, 1333 insertions(+), 158739 deletions(-)`
