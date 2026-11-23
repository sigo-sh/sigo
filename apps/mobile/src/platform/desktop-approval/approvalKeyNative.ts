import type { ClearedUserSessionIdentity } from "@sigla/users";

import { SiglaApprovalKey } from "../../../modules/sigla-approval-key/src";
import { approverKeyTag, type ApprovalKeyNative } from "./approvalKey";

/** 壳内唯一的原生审批密钥端口。 */
export const approvalKeyNative: ApprovalKeyNative = SiglaApprovalKey;

/**
 * 手机会话结束（退出 / 移除钱包 / 会话被拒）：删掉这条会话的审批密钥（规格 §4.4「随设备会话失效」）。
 * 尽力而为、不阻塞退出；电脑那边由 DO 在会话复验时通知删公钥，不依赖这一步。
 */
export function forgetApproverKey(identity: ClearedUserSessionIdentity): void {
  void approvalKeyNative.deleteKey(approverKeyTag(identity)).catch(() => undefined);
}
