import type { PairedLogoutResult } from "./pairedLogout";

/**
 * 退出没有完整移除这台设备（SIGLA-1710）：本机清理失败、server 会话没结束、交易授权待手机撤销或请求没送到——
 * 各项分别可见（SIGLA-1026），壳据此如实提示，不把「本机已退出」说成「设备已移除」。
 */
export class PairedLogoutIncompleteError extends Error {
  readonly kind = "pairedLogoutIncomplete" as const;
  readonly result: PairedLogoutResult;

  constructor(result: PairedLogoutResult) {
    super("This computer was not fully removed");
    this.name = "PairedLogoutIncompleteError";
    this.result = result;
  }
}
