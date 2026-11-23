// 消息请求在客户端的呈现规则（ADR-0252 §3，SIGLA-2137）：由会话 WS 的成员帧 + 本地会话条目算出横幅与输入栏状态。
// 纯函数，两壳只按结果渲染。
import type { DmMemberStatus } from "../../domain/value-objects/dmProtocol";

export interface DmMembersView {
  readonly self: DmMemberStatus;
  readonly peer: DmMemberStatus;
}

export interface DmRequestState {
  /** 我收到的是消息请求：显示接受 / 删除，请求里的链接不可点。回复即接受。 */
  readonly incoming: boolean;
  /** 我发出的是请求（对方还没接受）：我的消息标「已作为请求发送」，看不到已读。 */
  readonly outgoing: boolean;
  /** 发出的请求已用掉那一条（含发送中 / 失败待重试的那条）：输入栏锁住，直到对方接受。 */
  readonly sendLocked: boolean;
  /** 双方同在某一个群（ADR-0282 §7，SIGLA-2304）：请求卡显示固定安全提示。 */
  readonly sharedGroup: boolean;
}

/**
 * 成员帧到之前的兜底：open 答的就是会话 DO 里我的发送模式（request = 对方还没接受）。我自己是否收到请求要等成员帧。
 */
export function dmMembersFromOpenMode(mode: "direct" | "request"): DmMembersView {
  return { self: "accepted", peer: mode === "request" ? "request" : "accepted" };
}

export const NO_DM_REQUEST: DmRequestState = {
  incoming: false,
  outgoing: false,
  sendLocked: false,
  sharedGroup: false,
};

export function dmRequestStateOf(
  members: DmMembersView | null,
  hasSent: boolean,
  sharedGroup = false,
): DmRequestState {
  if (members === null) return NO_DM_REQUEST;
  const outgoing = members.peer === "request";
  return {
    incoming: members.self === "request",
    outgoing,
    sendLocked: outgoing && hasSent,
    sharedGroup,
  };
}
