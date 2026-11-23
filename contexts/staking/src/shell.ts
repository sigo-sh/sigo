/**
 * Staking context 的 `/shell` 门：壳（apps/web / apps/mobile）的 React-free 消费面
 * （无 React / web 栈，`arch-headless-purity` 机检）。
 *
 * 消费方：
 * - Staking 页 / Portfolio 质押弹窗的纯投影：余额四段与行、页头两项、账户 HYPE 汇总文案、7 天队列倒计时；
 *   入参是壳已取到的 overview / validators 与壳注入的跨 context 量（spot HYPE 可动用额）。
 * - Transfer / Stake / Unstake 表单：金额上限量化与校验、输入小数位、验证人候选、委托定位与 1 天锁定。
 *
 * 不收：要订阅数据的读模型（走 `.` 门 `use*` hook）；零消费者的名字（本门不是第二个胖包根）。
 */

// —— 余额 / 页头 / 账户汇总 ——
export {
  stakingAccountHypeText,
  stakingBalanceRowsOf,
  stakingBalancesView,
  stakingHeadlineOf,
} from "./application/stakingBalanceViews";
export { stakingTransferCountdown } from "./application/stakingFormat";

// —— 写面表单 ——
export { estimatedYearlyRewardHype } from "./domain/calculators/estimatedYearlyReward";
export { HYPE_WEI_DECIMALS } from "./domain/Staking";
export {
  stakingAmountInputOf,
  stakingDelegationOf,
  stakingValidatorOptionViews,
} from "./application/stakingFormViews";
