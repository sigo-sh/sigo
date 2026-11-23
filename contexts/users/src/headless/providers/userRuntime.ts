import type { UserSessionController } from "../../application/session/userSessionController";

/**
 * Users context 的壳级 runtime（SIGLA-1631）——目前只有会话状态机一条。
 *
 * 未来的资料写用例（SIGLA-1632/1633）消费同一个 controller 的方法，不再往 runtime 里塞 token；
 * token 永远留在 controller / 安全存储里。
 */
export interface UserRuntime {
  readonly session: UserSessionController;
}

export interface UserRuntimeDeps {
  readonly session: UserSessionController;
}

export function createUserRuntime(deps: UserRuntimeDeps): UserRuntime {
  return { session: deps.session };
}
