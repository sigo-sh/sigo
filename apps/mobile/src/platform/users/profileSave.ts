import {
  useUpdateUserProfileMutation,
  useUserFlowScope,
  useUserRuntime,
  useUserSessionActions,
  type ProfileUpdate,
  type UserProfile,
} from "@sigla/users";
import { sameUserFlowScope, UserApiError, userFlowScopeOf } from "@sigla/users/shell";

/**
 * 昵称 / 头像保存的失败语义（SIGLA-1633 接线）。
 *
 * 与用户名一样分「确认失败」和「写入结果未知」：`unconfirmed` 绝不能显示成
 * 「没保存」——响应丢失时服务端可能已经落库。UI 保留草稿，用户可重试。
 */
export type ProfileSaveFailureKind = "failed" | "unconfirmed" | "rateLimited" | "sessionExpired";

export class ProfileSaveError extends Error {
  readonly kind: ProfileSaveFailureKind;
  /** 429 的 `Retry-After` 秒数（适配器能安全解析时才有）。 */
  readonly retryAfterSeconds: number | undefined;

  constructor(kind: ProfileSaveFailureKind, options?: { readonly retryAfterSeconds?: number }) {
    super(kind);
    this.name = "ProfileSaveError";
    this.kind = kind;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

export function isProfileSaveError(error: unknown): error is ProfileSaveError {
  return error instanceof ProfileSaveError;
}

/** `UserApiError` allowlist 语义 → 编辑器反馈契约。 */
export function profileSaveErrorOf(error: unknown): ProfileSaveError {
  // 非 API 错误（含 controller 的 superseded / not-authenticated）一律按「写入结果未知」，
  // 由回读或下一次显式操作收口；不在这里按错误文案猜会话状态。
  if (!(error instanceof UserApiError)) return new ProfileSaveError("unconfirmed");
  switch (error.kind) {
    case "unauthorized":
      return new ProfileSaveError("sessionExpired");
    case "rate-limited":
      return new ProfileSaveError(
        "rateLimited",
        error.retryAfterSeconds === undefined
          ? undefined
          : { retryAfterSeconds: error.retryAfterSeconds },
      );
    case "validation":
    case "not-found":
      return new ProfileSaveError("failed");
    default:
      // network / server / unavailable / malformed / unknown：不能宣告没保存。
      return new ProfileSaveError("unconfirmed");
  }
}

/** 保存后采用的字段（服务端返回值成为编辑器新基线）。 */
type ProfileSaved = Pick<UserProfile, "displayName" | "bio" | "showTradingStats" | "discoverable">;

function savedOf(profile: UserProfile): ProfileSaved {
  return {
    displayName: profile.displayName,
    bio: profile.bio,
    showTradingStats: profile.showTradingStats,
    discoverable: profile.discoverable,
  };
}

/** 回读核对用：提交的简介 trim 后空串即服务端存的 null。 */
function normalizeBioForCompare(bio: string | null): string | null {
  const trimmed = bio?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** 只核对本次主动提交的字段：其他字段不参与「是否已保存」判断。 */
export function profileMatchesUpdate(update: ProfileUpdate, profile: UserProfile): boolean {
  if (update.displayName !== undefined && profile.displayName !== update.displayName) return false;
  if (update.bio !== undefined && profile.bio !== normalizeBioForCompare(update.bio)) return false;
  if (
    update.showTradingStats !== undefined &&
    profile.showTradingStats !== update.showTradingStats
  ) {
    return false;
  }
  if (update.discoverable !== undefined && profile.discoverable !== update.discoverable) {
    return false;
  }
  return true;
}

/**
 * 真实保存用例：PATCH /me；响应未知时**用真实 GET /me 回读**核对目标字段。
 *
 * 只有「PATCH 200」或「回读到的字段与提交目标一致」才 resolve 成已保存；
 * 读失败 / 读到旧值 / 其他字段不匹配都抛 `unconfirmed`，草稿与重试入口留在编辑器。
 */
export function useProfileEditSave(): (update: ProfileUpdate) => Promise<ProfileSaved> {
  const { session } = useUserRuntime();
  const updateProfile = useUpdateUserProfileMutation();
  const sessionActions = useUserSessionActions();
  // 与 username ports 同一判据：端口创建时的 scope（含 revision / walletEpoch）≠ 调用时
  // controller 的实时 scope ⇒ 不发 HTTP；A→B→A 同 wallet/userId 也会被拒绝。
  const flowScope = useUserFlowScope();
  const isCurrentFlow = () => sameUserFlowScope(flowScope, userFlowScopeOf(session.snapshot()));

  return async (update) => {
    if (!isCurrentFlow()) throw new ProfileSaveError("unconfirmed");
    try {
      const profile = await updateProfile.mutateAsync(update);
      return savedOf(profile);
    } catch (error) {
      const mapped = profileSaveErrorOf(error);
      if (mapped.kind !== "unconfirmed") throw mapped;
      // 回读前再核一次身份：不能把旧流程的「未知写」拿去读新身份的 /me。
      if (!isCurrentFlow()) throw new ProfileSaveError("unconfirmed");

      let profile: UserProfile;
      try {
        profile = await sessionActions.readCurrentProfile();
      } catch (readError) {
        // 回读失败只说明核对没完成；401 仍按会话失效投影，其余仍是「未知」。
        throw readError instanceof UserApiError && readError.kind === "unauthorized"
          ? new ProfileSaveError("sessionExpired")
          : new ProfileSaveError("unconfirmed");
      }
      if (!profileMatchesUpdate(update, profile)) throw new ProfileSaveError("unconfirmed");
      return savedOf(profile);
    }
  };
}
