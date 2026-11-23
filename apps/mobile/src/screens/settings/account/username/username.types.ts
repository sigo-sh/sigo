// 设名 / 改名屏的接线契约（SIGLA-1632）。
//
// 判据：UI 只认端口（ports）与结果投影，不 import users 会话、store 或 HTTP 传输——
// 真实适配器由 SIGLA-1631 的会话接线在父级注入；本阶段测试用同样的 props 传测试回调。
// 结果取值与 `docs/api/user-foundation/openapi.yaml` 对齐：
//   PUT /me/username 200 → saved；400 VALIDATION_ERROR → validation；401 → sessionExpired；
//   409 USERNAME_UNAVAILABLE → unavailable（含保留名，不只是被他人占用）；
//   409 USERNAME_COOLDOWN（必带 retryAt）→ cooldown；429 RATE_LIMITED → rateLimited（可带 Retry-After 秒数）；
//   网络中断 / 超时 / 5xx ⇒ 写入是否完成未知 → unconfirmed。
//   GET /usernames/{username}/availability 只回答占用，不是预约（服务端原话），故 available 只是提示。
//   GET /me 的核对同样要区分 401：会话失效是「需要重新登录」，不是「读取临时失败」。

/** 占用查询的结果投影：`failed` 表示查询本身没读到，不当作「可用」。 */
export type UsernameAvailabilityResult =
  { readonly status: "answered"; readonly available: boolean } | { readonly status: "failed" };

/** 设名步骤的附加选择（仅「关」才需要传，开是服务端默认）。 */
export interface UsernameSubmitOptions {
  readonly showTradingStats: false;
}

/** 提交结果投影（见上方 HTTP 映射）。 */
export type UsernameSubmitResult =
  | { readonly status: "saved"; readonly username: string }
  /** 409 USERNAME_UNAVAILABLE：被他人占用或命中保留名，UI 不应声称「被别人抢走」。 */
  | { readonly status: "unavailable" }
  | { readonly status: "cooldown"; readonly retryAt: string }
  | { readonly status: "validation" }
  | { readonly status: "sessionExpired" }
  /** 429：适配器能把 `Retry-After` 解析成秒数就带上，拿不到就不传（UI 不猜配额）。 */
  | { readonly status: "rateLimited"; readonly retryAfterSeconds?: number }
  /** 响应丢失 / 5xx / 超时：不知道写入是否完成，必须回读 /me 核对，不能宣告未保存。 */
  | { readonly status: "unconfirmed" };

/**
 * 核对「改名到底写没写进去」的回读投影。
 * 🔴 `failed` ≠ `read(undefined)`：读取失败只说明核对没完成，不能当成「还没设名 / 没保存」；
 * `sessionExpired` 是 401，必须走重新登录提示，不能永远停在「再核对」。
 */
export type CurrentUsernameRead =
  | { readonly status: "read"; readonly username: string | null }
  | { readonly status: "sessionExpired" }
  | { readonly status: "failed" };

/** 父级按真实会话接线的三个业务动作（本阶段只由测试或后续容器提供，不在此实现）。 */
export interface UsernameFormPorts {
  /** GET /usernames/{username}/availability。 */
  readonly checkAvailability: (username: string) => Promise<UsernameAvailabilityResult>;
  /**
   * PUT /me/username。设名步骤用户关掉「交易表现显示在主页」时带 `{ showTradingStats: false }`：
   * 适配器必须**先**把开关写成关闭、成功后才提交用户名（ADR-0247：地址不能在用户选择生效前被公开）；
   * 开关写失败按 `unconfirmed` 回读，不提交用户名。保持默认（开）时不传第二个参数。
   */
  readonly submit: (
    username: string,
    options?: UsernameSubmitOptions,
  ) => Promise<UsernameSubmitResult>;
  /** GET /me，仅用于提交结果未知时的核对。 */
  readonly readCurrentUsername: () => Promise<CurrentUsernameRead>;
}
