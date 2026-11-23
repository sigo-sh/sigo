// Bot tab 五态的优先级判定（SIGLA-1623 裁决，SIGLA-1654 落地）——纯函数，屏只按结果分支渲染。
//
// ① 未登录 → 登录 CTA；② 观察账户 → 空态 + 切换账户；⑤ 正常 → 对话。
// （③「不在白名单 → 未开通」已随白名单取消删除，SIGLA-1666：访问由 TestFlight 控制；④「没接模型 → 连接你的模型」
// 已随托管模型删除，ADR-0239 §9：没有自带 key 也直接进对话，SIGLA-1946。）
// ② 之后夹着「有可签钱包但没有用户会话」：一次「使用当前钱包继续」同时开通资料与 bot（SIGLA-1617）。
// `/me` 不挡首帧（ADR-0240）：有会话就进对话态，判定在后台对账，不是 ok 再切走。
// 其余是过渡 / 兜底态：身份未定、读本机会话或快照中、`/me` 读失败且无快照（可重试）、全局维护中、本构建没配 bot origin，
// 或本轮签不了登录（Android 平台未开放 / iOS mainnet 网络未开放——原因分开，文案不说错平台）。
import type { KeyFailure } from "@sigla/agent-tooling";

import type { BotAccess } from "../../infrastructure/client/botAccessApi";

export type BotTabState =
  | { readonly kind: "loading" }
  | { readonly kind: "guest" }
  /**
   * `platform` = 本平台还签不了原生登录（Android）；
   * `network` = 本网络未开放用户体系（iOS mainnet，登录必败，不冒充平台问题）；
   * `config` = 本构建没配 bot / User API origin。
   */
  | { readonly kind: "unavailable"; readonly reason: "platform" | "network" }
  | { readonly kind: "signIn" }
  | { readonly kind: "accessError" }
  | { readonly kind: "paused" }
  /**
   * `keyFailures` = 失效且在用的自带 key（ADR-0241 §2）；null = 没有自带 key 在用（托管模型，照常可聊）。
   * 非 null 且不是 ok ⇒ 列表每行预览位换红字原因、点行去修（SIGLA-1680，原首屏横幅 SIGLA-1655）。
   */
  | {
      readonly kind: "chat";
      readonly userId: string;
      readonly keyFailures: readonly KeyFailure[] | null;
    };

export interface BotTabInputs {
  /** 读身份：未定 / 确已未登录 / 有活跃账户。 */
  readonly identity: "pending" | "guest" | "account";
  /** 本平台 + 本网络能否签原生登录（iOS testnet 才 ready）。 */
  readonly nativeLoginAvailability: "ready" | "platform" | "network";
  /** undefined = 还在读本机会话；null = 没有有效会话。 */
  readonly session: { readonly userId: string } | null | undefined;
  /** 读本机会话失败（安全存储报错）：不会自己好，要给重试，不能当「还在读」一直等。 */
  readonly sessionFailed: boolean;
  /** undefined = `/me` 还没回且没有快照；`error` = 读失败且没有快照。 */
  readonly access: BotAccess | "error" | undefined;
  /** 本机[[首页快照]]已读完（有没有都算）。 */
  readonly localReady: boolean;
}

export function resolveBotTabState(input: BotTabInputs): BotTabState {
  if (input.identity === "pending") return { kind: "loading" };
  if (input.identity === "guest") return { kind: "guest" };
  if (input.sessionFailed) return { kind: "accessError" };
  if (input.session === undefined) return { kind: "loading" };
  if (input.session === null)
    return input.nativeLoginAvailability === "ready"
      ? { kind: "signIn" }
      : { kind: "unavailable", reason: input.nativeLoginAvailability };
  const { access } = input;
  if (access === undefined)
    return input.localReady
      ? { kind: "chat", userId: input.session.userId, keyFailures: null }
      : { kind: "loading" };
  if (access === "error") return { kind: "accessError" };
  switch (access.status) {
    // 会话失效：调用方清 token 后 session 回到 null ⇒ 落 signIn；清理完成前这一帧仍算加载。
    case "session_invalid":
      return { kind: "loading" };
    case "paused":
      return { kind: "paused" };
    case "ok":
      return {
        kind: "chat",
        userId: input.session.userId,
        keyFailures: access.keyFailures,
      };
  }
}

/**
 * 该态下可用 bot 的所有者：string = 已开通的 user_id；undefined = 还没定下来（加载 / 等签名 / `/me` 待重试）；
 * null = 当前账户用不了 bot（未登录 / 不可用 / 维护中）。
 */
export function botOwnerOf(state: BotTabState): string | null | undefined {
  switch (state.kind) {
    case "chat":
      return state.userId;
    case "loading":
    case "signIn":
    case "accessError":
      return undefined;
    case "guest":
    case "unavailable":
    case "paused":
      return null;
  }
}
