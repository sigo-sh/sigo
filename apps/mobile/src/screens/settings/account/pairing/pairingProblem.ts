// 扫到的码不可用时在扫码页就地说明（设计稿 mobile-scan）：过期 / 已用 / 非 Sigla 码。相机权限两态归扫码页自己。
import { UserApiError } from "@sigla/users/shell";

export type PairingProblem = "expired" | "used" | "not-sigla";

/** 扫码 / 签批时 server 的拒绝 → 扫码页落点；其余错误不归这里（就地显示可重试）。 */
export function pairingProblemOf(error: unknown): PairingProblem | null {
  if (!(error instanceof UserApiError)) return null;
  switch (error.serverCode) {
    case "PAIRING_EXPIRED":
    case "PAIRING_NOT_FOUND":
      return "expired";
    case "PAIRING_ALREADY_SCANNED":
    case "PAIRING_CLOSED":
    case "PAIRING_FORBIDDEN":
      return "used";
    default:
      return null;
  }
}
