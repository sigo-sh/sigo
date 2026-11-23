// read-identity 协调器（ADR-0058 / ADR-0173 / ADR-0182）—— 把活跃账户记录归一成单一 ReadIdentity。
// mobile 只有本机账户（助记词派生 / 导入私钥）：身份就是活跃账户本身，没有登录会话可回水确认。
// 纯函数，可脱框架单测。仅读身份不签名（ADR-0013）。
import type { ActiveAccountIdentity } from "./activeAccountStore";
import type { ReadIdentity } from "./readIdentityContext";

/** 账户切换态（ADR-0173 决策 5）：切换命令发布的「身份未定」。 */
export interface AccountSwitchInput {
  /** 账户切换进行中 ⇒ 身份未定（骨架），不发布任何账户的地址。 */
  readonly switching: boolean;
}

const NOT_SWITCHING: AccountSwitchInput = { switching: false };

export function resolveReadIdentity(
  active: ActiveAccountIdentity | undefined,
  accountSwitch: AccountSwitchInput = NOT_SWITCHING,
): ReadIdentity {
  // 账户切换中：新身份就绪前一律身份未定——不得出现「新头像 + 旧持仓」帧（ADR-0173 决策 5 第 4 步）。
  // 账户读屏走骨架，以地址为 key 的读与用户态 WS 订阅随地址缺席一并释放。
  if (accountSwitch.switching) return { status: "loading", address: undefined };
  if (active === undefined) return { status: "unauthenticated", address: undefined };
  return {
    status: "authenticated",
    address: active.address,
    loginMethod: active.loginMethod,
    provenance: "live",
  };
}
