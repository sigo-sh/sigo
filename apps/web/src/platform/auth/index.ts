// platform/auth —— web 壳的 AuthSession 输入适配层（ADR-0055；与 apps/mobile/src/platform/auth 对称）。
// 编排/状态在 @sigla/account（AuthSession/SessionState）；本层只出配对手机腿接线（ADR-0207）与 web context。

export { WebAuthSessionProvider } from "./web-auth-session/WebAuthSessionProvider";
export { useHyperliquidAuth } from "./useHyperliquidAuth";
export { useLoginGuardedAction } from "./useLoginGuardedAction";
export {
  useCloseLoginDialog,
  useCompleteLoginDialog,
  useLoginDialogOpen,
  useOpenLoginDialog,
} from "./loginDialogStore";
export type { HyperliquidAuthValue } from "./types";
