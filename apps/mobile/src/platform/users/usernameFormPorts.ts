import {
  useCheckUsernameAvailability,
  useSetUsernameMutation,
  useUpdateUserProfileMutation,
  useUserFlowScope,
  useUserRuntime,
  useUserSessionActions,
  type UserProfileCheck,
} from "@sigla/users";
import { sameUserFlowScope, UserApiError, userFlowScopeOf } from "@sigla/users/shell";

import type {
  CurrentUsernameRead,
  UsernameFormPorts,
  UsernameSubmitResult,
} from "../../screens/settings/account/username/username.types";

/**
 * 设名 / 改名的真实业务端口（SIGLA-1632 接线）。
 *
 * UI 只拿到这三个函数：token、controller、HTTP 传输都不出现在 props 里。
 * - 占用查询与提交走 users 根 headless 的 React Query mutation（缓存写回与身份守卫在 context 内）；
 * - 回读核对走 `readCurrentProfileCheck` 的**真实 GET /me**，不读 React Query 的 fresh cache——
 *   否则一次本地缓存命中就会被当成「网络确认」。
 */
export function useUsernameFormPorts(): UsernameFormPorts {
  const { session } = useUserRuntime();
  const checkAvailability = useCheckUsernameAvailability();
  const setUsername = useSetUsernameMutation();
  const updateProfile = useUpdateUserProfileMutation();
  const sessionActions = useUserSessionActions();
  // 创建这组端口时的非 secret 身份 + 会话 revision / walletEpoch；调用时再与 controller 的
  // **实时** scope 比对。不能只信旧 snapshot 的布尔 / layout 更新的 ref：controller 已 bind 到 B
  // 或 A→B→A 新 revision 而 React 尚未重渲染的窗口里，旧端口必须拒绝，绝不能拿新凭据执行旧草稿。
  const flowScope = useUserFlowScope();
  const isCurrentFlow = () => sameUserFlowScope(flowScope, userFlowScopeOf(session.snapshot()));

  return {
    checkAvailability: async (username) => {
      if (!isCurrentFlow()) return { status: "failed" };
      try {
        const availability = await checkAvailability.mutateAsync(username);
        return { status: "answered", available: availability.available };
      } catch {
        // 查询失败只说明没查到，永远不当作「可用」。
        return { status: "failed" };
      }
    },
    submit: async (username, options) => {
      if (!isCurrentFlow()) return { status: "unconfirmed" };
      try {
        // 用户在设名步骤关掉了公开开关：先写开关、成功后才提交用户名，保证地址不会在选择生效前被公开。
        if (options?.showTradingStats === false) {
          await updateProfile.mutateAsync({ showTradingStats: false });
          if (!isCurrentFlow()) return { status: "unconfirmed" };
        }
        const profile = await setUsername.mutateAsync(username);
        // 服务端 200 必须带回用户名；缺失说明响应不可信，按未确认处理，让上层回读。
        return profile.username === null
          ? { status: "unconfirmed" }
          : { status: "saved", username: profile.username };
      } catch (error) {
        return usernameSubmitResultOf(error);
      }
    },
    readCurrentUsername: async () => {
      if (!isCurrentFlow()) return { status: "failed" };
      try {
        return currentUsernameReadOf(await sessionActions.readCurrentProfileCheck());
      } catch {
        return { status: "failed" };
      }
    },
  };
}

/**
 * `UserApiError` allowlist 语义 → 表单契约（`docs/api/user-foundation/openapi.yaml`）：
 * 401 → sessionExpired；409 USERNAME_UNAVAILABLE / COOLDOWN；429 Retry-After；
 * 400 → validation；网络 / 超时 / 5xx / 未知响应 = 写入是否完成未知 → unconfirmed。
 */
export function usernameSubmitResultOf(error: unknown): UsernameSubmitResult {
  if (!(error instanceof UserApiError)) return { status: "unconfirmed" };
  switch (error.kind) {
    case "unauthorized":
      return { status: "sessionExpired" };
    case "rate-limited":
      return error.retryAfterSeconds === undefined
        ? { status: "rateLimited" }
        : { status: "rateLimited", retryAfterSeconds: error.retryAfterSeconds };
    case "validation":
    case "not-found":
      if (error.serverCode === "USERNAME_UNAVAILABLE") return { status: "unavailable" };
      if (error.serverCode === "USERNAME_COOLDOWN" && error.retryAt !== undefined)
        return { status: "cooldown", retryAt: error.retryAt };
      return { status: "validation" };
    default:
      // network / server / unavailable / malformed / unknown：响应是否已落库无法判断。
      return { status: "unconfirmed" };
  }
}

/** 回读投影：401 与会话失效分开，读取失败不等于「还没设名」。 */
export function currentUsernameReadOf(check: UserProfileCheck): CurrentUsernameRead {
  switch (check.status) {
    case "read":
      return { status: "read", username: check.profile.username };
    case "sessionExpired":
      return { status: "sessionExpired" };
    case "failed":
      return { status: "failed" };
  }
}
