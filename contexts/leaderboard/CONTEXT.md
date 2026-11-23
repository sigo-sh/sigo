# Leaderboard Context

排行榜 context(`@sigla/leaderboard`)：Hyperliquid 全局交易者表现的只读投影。与单账户 [Portfolio](../portfolio/CONTEXT.md) disjoint，二者禁互引。

## Ownership

Leaderboard 拥有 Hyperliquid 全局交易者表现排行榜的只读模型：交易者 Address、账户价值，以及 `day` / `week` / `month` / `allTime` 窗口的 PNL、ROI、Volume。它不拥有订单、账户资产或 Portfolio 的单账户历史。

## Published Language

- `LeaderboardRow`：保留 source identity、完整 Address、归一化后的可空 `displayName`、唯一 Trader 展示投影 `traderLabel`、BigNumber `accountValue` 与四窗口表现。
- `LeaderboardWindow`：唯一维护 `24h / 7D / 30D / All-time` 到 `day / week / month / allTime` 的映射，未知值显式失败。
- `LeaderboardStatsRepository`：按 Sigla network 读取唯一 stats endpoint，支持 abort，并把 transport / HTTP / JSON / schema failure 收敛为稳定错误。
- `parseLeaderboardStats`：未发布 wire contract 的 ACL；原子校验完整响应，将 `vlm` 归一化为 `volume`。
- `LeaderboardVaultsStatsRepository` / `parseLeaderboardVaultsStats` / `LeaderboardVaultSummary`：本 context 自持的最小 vaults stats ACL，只解码地址、名称与 relationship type，协议 vault 判别归读模型；不依赖 Vaults runtime。
- `leaderboardExcludedAddresses` / `excludeLeaderboardSystemAccounts`：排除 child vault、名称为 `Liquidator` / `Hyperliquidity Provider (HLP)` 的 vault、`0xffff…ffff` 和当前网络 Unit treasury / extraTreasury。地址按小写比较，过滤先于排名、搜索、分页与计数；Unit 地址从 kernel 包根消费，与 Funds 共用一份协议事实。
- `projectLeaderboardOrdering`：按四个金融指标与当前窗口建立稳定排序；Rank 始终是完整集合的降序一基位置，升序仅改变展示顺序。
- `useLeaderboardOrdering` / `bindLeaderboardPreferenceStorage`（预取式 storage 的键经 `bindLeaderboardPreferenceKeys`）：两壳共用的排序切换 hook（换列从升序起、同列升降翻转，选择即落盘）；偏好用 Sigla 自有版本化 key 存进壳注入的同步 storage（web 注 localStorage，RN 无 localStorage 由 mobile 注适配器），缺失、损坏或旧版本安全回退 PNL 降序，未注入或 storage 抛错退化为会话内存态。
- `useLeaderboardWindow`：与排序共用壳注入的 storage；默认 `30D`（`month`），选择即以窗口裸串写入 `sigla.leaderboard.window.v1`，刷新或重启保持。缺失、损坏或未知值回退 `month`；storage 不可用时保留本会话选择。窗口偏好与 Vaults 独立。
- `projectLeaderboardSearch`：先按当前 ordering 为完整集合生成全局 Rank，查询 trim 后转小写，为空返回全量，否则对地址与 displayName（非 null）做不区分大小写的包含匹配（`LeaderboardRow.matchesSearch`），命中行保持原 Rank 与相对顺序。
- `projectLeaderboardPagination`：对已排名集合做页切片投影（页范围 / 总数 / 前后可翻），越界页夹到仍有效的末页；`LEADERBOARD_PAGE_SIZES` 为 web 每页条数选项。
- `projectLeaderboardWindow`：只为既有 Ranked rows 选择当前窗口表现，保留 row identity、Rank 与相对顺序。
- `useLeaderboard`：页面与后续交互共同消费的 React Query owner；两份 stats 读口经 `leaderboardRuntimeSlot`（`createLeaderboardRuntime`，壳装配，测试走 `/testing` 的 `createTestLeaderboardRuntime`）注入。
- `.` 门只出类型、`use*` hook 与装配（ADR-0323 §5）：搜索 / 窗口 / 分页 / 排名投影经 `useLeaderboardSearch` / `useLeaderboardWindowRows` / `useLeaderboardPagination` / `useLeaderboardTraderRank` 等读模型 hook 交给壳，公式仍在 application。
- 金额 / ROI 展示格式化已下沉 kernel（`formatSignedOfficialUsd` / `formatSignedRatioPercent`）：金额走官方报价镜像门、符号取自原值；ROI 是无量纲比率，BigNumber ×100 后走 `formatPercent`。
- 涨跌色调已下沉 kernel（`valueSignTone`）：原始 BigNumber 符号投影为 `up / down / neutral`，0 与 -0 中性；两壳只映射到各自语义颜色，不在壳内比较金额。

## Upstream ACL

数据来自 `https://stats-data.hyperliquid.xyz/{Mainnet|Testnet}/{leaderboard|vaults}`，两份并行读取。Hyperliquid 官方文档未发布这些 stats endpoint/schema 与榜单排除口径，因此 live wire 只能停留在 infrastructure ACL；畸形响应原子失败，不产生部分 read model。排除规则镜像 2026-10-10 官方 testnet Leaderboard bundle 与 live wire（SIGLA-1347 triage）。HLP 的协议 vault 身份见 [HL 官方文档](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults/protocol-vaults)。

**有意偏离官方的回退**：vaults 辅助读失败时，只降级动态 vault 排除，静态系统与 Unit 地址仍排除，Leaderboard 主请求成功即可展示；官方此时丢掉全部排除集。AbortError 继续向 React Query 透传，取消不伪装成成功。

## Boundary with Portfolio

Portfolio 是单个账户的跨产品总览与历史投影；Leaderboard 是全局交易者集合的公开排名。两者不互引、不共享 repository，也不把全局榜单塞进 Portfolio Published Language。
