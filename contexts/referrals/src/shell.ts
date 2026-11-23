// `@sigla/referrals/shell`：两壳**非渲染代码**专用门（ADR-0323 §5 落地注 SIG-111）。消费方：
// - `/join` 落地页：路径码归一（`normalizeJoinCode`）与展示态判定（`resolveJoinInviteView`）；
// - Create Code / Portfolio 卡的分成比例（`resolveReferralBenefits`，入参是壳已取到的 referrer 状态）；
// - `setReferrer` 拒绝原文分类出文案（渲染期与提交结果回调里同一份 `classifySetReferrerError`）。
// 无 React / zustand；要订阅数据 / 持态的读模型走 `.` 门的 hook。只放壳确有消费的名字。
export { normalizeJoinCode, resolveJoinInviteView } from "./domain/joinInvite";
export { resolveReferralBenefits } from "./domain/referralBenefits";
export { classifySetReferrerError } from "./domain/referralErrors";
