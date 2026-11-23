// 头像上传 / 移除失败的归类（SIGLA-1963）：文案键 + 「写入结果是否未知」。
// 错误映射对齐 web `ProfileAvatarField`；superseded（身份已切换）由调用方先行静默，不进这里。
import { UserApiError } from "@sigla/users/shell";

export type ProfileAvatarProblem = "tooLarge" | "unsupportedType" | "rateLimited" | "failed";

export interface ProfileAvatarFailure {
  readonly problem: ProfileAvatarProblem;
  /** 请求可能已落库（网络错误 / 响应丢失 / 响应畸形）：界面必须回读服务端真实状态，不能停在旧头像。 */
  readonly resultUnknown: boolean;
}

export function avatarFailureOf(error: unknown): ProfileAvatarFailure {
  if (!(error instanceof UserApiError)) return { problem: "failed", resultUnknown: true };
  if (error.serverCode === "PAYLOAD_TOO_LARGE")
    return { problem: "tooLarge", resultUnknown: false };
  if (error.serverCode === "UNSUPPORTED_IMAGE_TYPE")
    return { problem: "unsupportedType", resultUnknown: false };
  if (error.kind === "rate-limited") return { problem: "rateLimited", resultUnknown: false };
  const unknown =
    error.kind === "network" || error.kind === "unknown" || error.kind === "malformed";
  return { problem: "failed", resultUnknown: unknown };
}

/** 头像操作的受控面：屏只读状态、触发动作，不碰 session / HTTP（注入同 `onSave`）。 */
export interface ProfileAvatarActions {
  /** 上传或移除在途。 */
  readonly busy: boolean;
  /** 最近一次失败；开始新操作时清空。 */
  readonly problem: ProfileAvatarProblem | null;
  readonly upload: () => void;
  readonly remove: () => void;
}
