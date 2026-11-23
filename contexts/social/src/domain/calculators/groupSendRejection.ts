// 群发送被拒后的 Not sent 行（ADR-0282 §2，SIGLA-2328 照 `*-group-rejection` 稿）：拒绝码 → 能做什么。
// 两壳只渲染：原因文案按码本地化，动作与倒计时从这里取。
//  * 带剩余秒数（限速 / 慢速 / 重复 / 冷静期 / 禁言）：Retry 倒计时到 0 才可点，不给 Edit（同样的正文等一会儿就能发）；
//  * 其余码：再发一样会再被拒，不给 Retry，给 Edit（正文放回输入框改）；不是成员给 Join group（SIGLA-2335）；
//  * 带图被拒（IMAGE_REJECTED / MEDIA_NOT_ALLOWED）与密钥被拦（SECRET_DETECTED）：不能放回输入框，只给 Delete；
//    密钥被拦本地也藏起原文。Delete 恒在。
import type { GroupRpcError } from "../value-objects/groupProtocol";

/**
 * 群发送的拒绝码：服务端 RPC 拒绝码，外加客户端本地落的 `IMAGE_REJECTED`（图片上传被 CSAM 闸拒收，
 * HTTP 422，ADR-0282 R11）——图片没进消息，壳在线程里落一条本地失败行。
 */
export const GROUP_IMAGE_REJECTED = "IMAGE_REJECTED" as const;

/** 群发送失败行的拒绝码：服务端 RPC 拒绝码 + 本地图片拒收。 */
export type GroupSendRejectionCode = GroupRpcError | typeof GROUP_IMAGE_REJECTED;

/** 一条被拒的群消息：拒绝码 + 可重试时刻（ISO；只有带剩余秒数的码有）。 */
export interface GroupSendRejectionInput {
  readonly code: string;
  readonly retryAt: string | null;
}

export interface GroupSendRejectionPlan {
  readonly code: string;
  /** null = 不给 Retry；否则倒计时剩余秒数（向上取整），到 0 `ready`。 */
  readonly retry: { readonly secondsLeft: number; readonly ready: boolean } | null;
  /** 能不能把正文放回输入框改。 */
  readonly edit: boolean;
  /** 不是成员（NOT_MEMBER）：给 Join group（照 `*-group-rejection` 稿）。 */
  readonly join: boolean;
}

const NO_EDIT_CODES: ReadonlySet<string> = new Set(["SECRET_DETECTED", GROUP_IMAGE_REJECTED]);

export function groupSendRejectionPlanOf(
  rejection: GroupSendRejectionInput,
  message: { readonly hasImages: boolean },
  nowMs: number,
): GroupSendRejectionPlan {
  const retryAtMs = rejection.retryAt === null ? Number.NaN : Date.parse(rejection.retryAt);
  if (Number.isFinite(retryAtMs)) {
    // 毫秒是整数：余数向上进到整秒（不提前放行）。
    const leftMs = Math.max(0, retryAtMs - nowMs);
    const secondsLeft = Math.trunc((leftMs + 999) / 1000);
    return {
      code: rejection.code,
      retry: { secondsLeft, ready: secondsLeft === 0 },
      edit: false,
      join: false,
    };
  }
  return {
    code: rejection.code,
    retry: null,
    // 不是成员（NOT_MEMBER）：照稿给 Join group 代替 Edit。
    edit:
      !message.hasImages && !NO_EDIT_CODES.has(rejection.code) && rejection.code !== "NOT_MEMBER",
    join: rejection.code === "NOT_MEMBER",
  };
}

/** 被拒后本地也不再显示原文（密钥被拦）：壳把气泡正文换成占位说明。 */
export function groupRejectionHidesBody(code: string): boolean {
  return code === "SECRET_DETECTED";
}

/** 剩余时长（Retry 倒计时）：< 1 分钟 `42s` · < 1 小时 `9m 43s` · < 1 天 `1h 52m` · 其余 `6d 4h`。 */
export function formatGroupRetryCountdown(seconds: number): string {
  const s = Math.max(0, Math.trunc(seconds));
  if (s >= 86_400) return `${Math.trunc(s / 86_400)}d ${Math.trunc((s % 86_400) / 3_600)}h`;
  if (s >= 3_600) return `${Math.trunc(s / 3_600)}h ${Math.trunc((s % 3_600) / 60)}m`;
  if (s >= 60) return `${Math.trunc(s / 60)}m ${s % 60}s`;
  return `${s}s`;
}
