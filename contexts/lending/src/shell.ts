/**
 * Lending context 的 `/shell` 门：壳（apps/web / apps/mobile）的 React-free 消费面
 * （无 React / web 栈，`arch-headless-purity` 机检）。
 *
 * 消费方：
 * - Earn 比率 / 价格 / Health Factor 展示格式（两壳同口径的纯函数）；
 * - Earn 表格展示行（排序 + 数量串 + 禁用原因）与动作会话失效判据（换号 / 登出 / token 退出候选即关窗）；
 * - Earn 四个金额弹窗 / sheet 的表单投影（选中项 + 草稿 → 校验、提交命令、MAX 回填与信息行）；
 * - Trade 页 spot 行单 token Repay 入口（入口判定 + 选项投影 + 开窗前复核，复核在点击回调里调）。
 * 入参都是壳已取到的表格投影 / 账户读 / 跨 context 量（账户模式、Spot available）与本地草稿态。
 *
 * 不收：要订阅数据的读模型（走 `.` 门 `use*` hook）；零消费者的名字（本门不是第二个胖包根）。
 */

export {
  EARN_NOT_APPLICABLE,
  formatEarnHealthFactor,
  formatEarnLiquidationPrice,
  formatEarnOraclePrice,
  formatEarnRate,
} from "./domain/earnDisplayFormat";
export { resolveEarnActionSession } from "./application/earnActionSession";
export { earnBorrowDisplayRows, earnSupplyDisplayRows } from "./application/earnTableDisplayRows";
export {
  lendingBorrowFormOf,
  lendingRepayFormOf,
  lendingSupplyFormOf,
  lendingWithdrawFormOf,
} from "./application/lendingAmountForms";
export { lendingRepayEntryView } from "./application/repay/lendingRepayEntryView";
