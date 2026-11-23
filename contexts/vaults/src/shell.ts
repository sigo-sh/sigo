/**
 * Vaults context 的 `/shell` 门：壳（apps/web / apps/mobile）的 React-free 消费面
 * （无 React / zustand / web 栈，`arch-headless-purity` 机检，与 `/server` 同污染规格）。
 *
 * 消费方（ADR-0323 §5）：
 * - 列表页：收 `useVaultDiscovery` 读回的行 + 壳本地搜索 / 筛选 / 排序 / 范围态，出分区、展示行、分页与档位常量。
 * - 详情页：收 `useVaultDetail` 读回的 detail（经 props 下传），出可用档位、判据、展示串、hero 图投影、
 *   depositors 表与当前账户的存款权益行。
 * - 存取 / 创建表单：收表单输入与可用余额，出上限、校验、锁定判据与规则常量。
 *
 * 不收：要订阅数据的读模型（走 `.` 门 `use*` hook）；零消费者的名字（本门不是第二个胖包根）。
 */

// —— 列表 ——
export { paginateVaults } from "./application/vaultDiscovery";
export {
  VAULT_DISCOVERY_OPTIONS,
  vaultDiscoveryListOf,
  vaultDiscoveryRowOf,
  vaultDiscoveryRowsOf,
} from "./application/views/vaultDiscoveryView";

// —— 详情 ——
export { findVaultDepositorEquity } from "./application/vaultDetail";
export { projectVaultDepositors } from "./application/vaultDepositors";
export {
  vaultDetailRangeSelection,
  vaultDetailViewOf,
  vaultHeroChartOf,
  vaultRangePerformanceOf,
} from "./application/views/vaultDetailView";

// —— 存取 / 创建表单 ——
export { quantizeVaultDepositAvailableBalance } from "./domain/calculators/vaultAvailableBalance";
export {
  assessVaultCreation,
  VAULT_CREATION_RULES,
  vaultTransferAmountModel,
} from "./application/views/vaultWriteForms";
