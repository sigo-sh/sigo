import { isUnauthorizedUserApiError, userApiErrorKindOf } from "../../domain/userApiError";
import {
  normalizeUserWalletAddress,
  type UserSessionRecord,
  type UserSessionTarget,
} from "../../domain/userSession";
import { UserSessionOperationError } from "../../domain/userSessionError";
import { createLiveSessionRotation, signedOutReasonOf } from "./liveSessionRotation";
import { liveSessionOf, type LiveUserSession } from "./liveUserSession";
import { sessionBoundFavoriteSyncApi } from "./sessionBoundFavorites";
import { createSessionIdentityOperations } from "./sessionIdentityOperations";
import {
  clearUserWalletSessions,
  exchangeUserSession,
  logoutUserSession,
  restoreUserSession,
  revokeSessionsInBackground,
} from "./userSession";
import {
  IDLE_SNAPSHOT,
  type UserSessionController,
  type UserSessionControllerDeps,
  type UserSessionErrorKind,
  type UserSessionSnapshot,
} from "./userSession.types";

export type {
  ClearedUserSessionIdentity,
  UserProfileCheck,
  UserSessionController,
  UserSessionControllerDeps,
  UserSessionErrorKind,
  UserSessionSnapshot,
  UserSessionStatus,
  UserSignedOutReason,
  UserSignOutNotice,
} from "./userSession.types";

/**
 * 用户会话状态机（SIGLA-1631）——React-free，壳用 `useSyncExternalStore` 订阅。
 *
 * 不变量：
 * 1. **每个 await 之后、副作用之前核对 `revision` + 会话引用**；旧成功 / 旧 401 不能改新身份；
 * 2. **只有明确失效清会话**：401 / 本地过期 / 本人响应身份错配；临时失败交给 React Query 只读保留；
 * 3. **退出 / 清理只等本机**：远端撤销后台尽力，不 await、不保留 token 补撤销；
 * 4. **所有请求按会话记录的 `apiOrigin` 路由**，不在环境变化后把旧 token 发错地方；
 * 5. **access token 只在内存**（ADR-0249）：过期或遇 401 先用 refresh token 轮换一次再重试原请求一次；
 *    同一条会话同时只有一个刷新在途；换过身份的轮换结果不发布给新身份，只写回发起身份自己的记录
 *    （编排与跨执行上下文串行见 `liveSessionRotation.ts`）。
 */
export function createUserSessionController(
  deps: UserSessionControllerDeps,
): UserSessionController {
  let session: LiveUserSession | null = null;
  let target: UserSessionTarget | null = null;
  let walletAddress: string | null = null;
  let walletEpoch = 0;
  let revision = 0;
  let snapshot: UserSessionSnapshot = buildSnapshot(IDLE_SNAPSHOT, deps.signer !== null);
  const listeners = new Set<() => void>();
  /** 同一身份（origin + 地址）的「读存储 → 发布 / 写存储 → 发布」串行临界区。 */
  const identityLocks = new Map<string, Promise<unknown>>();
  const rotation = createLiveSessionRotation({
    deps,
    current: () => ({ session, revision }),
    withIdentityLock,
    invalidate: invalidateSession,
  });
  const { withAccess, revokeLive, revokeTokenInBackground } = rotation;
  const identityOperations = createSessionIdentityOperations({
    deps,
    current: () => ({ session, revision }),
    withAccess,
    invalidate: invalidateSession,
  });

  function buildSnapshot(
    state: Omit<UserSessionSnapshot, "loginAvailable">,
    loginAvailable: boolean,
  ): UserSessionSnapshot {
    return { ...state, loginAvailable };
  }

  function commit(patch: Partial<Omit<UserSessionSnapshot, "loginAvailable">>): void {
    snapshot = buildSnapshot(
      { ...snapshot, ...patch, revision, walletEpoch },
      deps.signer !== null,
    );
    for (const listener of listeners) listener();
  }

  /**
   * 同一身份的「读存储 → 发布」与「写存储 → 清理 → 发布」互斥。
   * 关键不是 store 自身的串行（那只保证单次读写原子），而是**发布与清理**也在同一临界区：
   * 过期写入必须清理完，新的 restore 才能读到；publish 时再核对一次 revision。
   */
  function withIdentityLock<T>(at: UserSessionTarget, task: () => Promise<T>): Promise<T> {
    const key = `${at.apiOrigin}|${at.walletAddress}`;
    const previous = identityLocks.get(key) ?? Promise.resolve();
    const result = previous.then(task, task);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    identityLocks.set(key, tail);
    void tail.then(() => {
      if (identityLocks.get(key) === tail) identityLocks.delete(key);
    });
    return result;
  }

  function resetToIdle(): void {
    session = null;
    target = null;
    if (walletAddress !== null) walletEpoch += 1;
    walletAddress = null;
    revision += 1;
    // `explicit` 只用于让 headless 侧清掉该身份的内存资料；idle 页面不展示退出原因。
    commit({ ...IDLE_SNAPSHOT, signedOutReason: "explicit", revision, walletEpoch });
  }

  function bindWallet(address: string | null): void {
    const next = address === null ? null : normalizeUserWalletAddress(address);
    const apiOrigin = next === null ? null : deps.resolveApiOrigin();
    const sameWallet = next === walletAddress;
    const sameOrigin = apiOrigin === (target?.apiOrigin ?? null);
    const recovering =
      sameWallet &&
      sameOrigin &&
      snapshot.status !== "session-error" &&
      snapshot.status !== "unavailable";
    // 同地址同环境的普通重复绑定不重置；「会话读失败 / 环境刚可用」允许同地址重试。
    if (recovering) return;

    session = null;
    target = null;
    // 首次从「无账户」绑定不算切换：冷启深链直达资料页时，页面基线 epoch 仍有效。
    if (!sameWallet && walletAddress !== null) walletEpoch += 1;
    walletAddress = next;
    revision += 1;
    const boundRevision = revision;
    if (next === null) {
      commit({ ...IDLE_SNAPSHOT, revision: boundRevision, walletEpoch });
      return;
    }
    if (apiOrigin === null) {
      commit({
        status: "unavailable",
        walletAddress: next,
        apiOrigin: null,
        userId: null,
        sessionPresent: false,
        signedOutReason: null,
        signOutNotice: "none",
        signingOut: false,
        error: null,
        revision: boundRevision,
      });
      return;
    }
    target = { apiOrigin, walletAddress: next };
    commit({
      status: "restoring",
      walletAddress: next,
      apiOrigin,
      userId: null,
      sessionPresent: false,
      signedOutReason: null,
      signOutNotice: "none",
      signingOut: false,
      error: null,
      revision: boundRevision,
    });
    void restore(boundRevision);
  }

  async function restore(operationRevision: number): Promise<void> {
    const atStart = target;
    if (atStart === null) return;
    // 刷新锁在外、身份临界区在内（与轮换同序，免得互等）：读记录 → 刷新 → 写回整段跨执行上下文串行。
    await rotation.withRefreshLock(atStart, () =>
      withIdentityLock(atStart, async () => {
        if (operationRevision !== revision) return;
        let outcome;
        try {
          outcome = await restoreUserSession(deps, atStart, deps.now());
        } catch (error) {
          if (operationRevision !== revision) return;
          commit({ status: "session-error", error: errorKindOf(error) });
          return;
        }
        // 读存储期间可能已发生新的切换 / 登录：只在同一 revision 下发布。
        if (operationRevision !== revision) return;
        if (outcome.kind === "absent") {
          commit({ status: "signed-out", signedOutReason: null, error: null });
          return;
        }
        if (outcome.kind === "expired") {
          // 过期的是**这条记录的身份**，不是「上一个绑定过的身份」：A→B→A 时只清 A，
          // 不能顺手把仍有效的 B 资料删掉。
          commit({ status: "signed-out", signedOutReason: "expired", error: null });
          notifyCleared(atStart, outcome.session);
          return;
        }
        const restored = await rotation.restoreLive(atStart, outcome.session, operationRevision);
        if (restored.kind === "superseded") return;
        if (restored.kind === "rejected") {
          commit({
            status: "signed-out",
            signedOutReason: signedOutReasonOf(restored.error),
            error: null,
          });
          notifyCleared(atStart, outcome.session);
          return;
        }
        session = restored.live;
        revision += 1;
        commit({
          status: "ready",
          userId: outcome.session.userId,
          sessionPresent: true,
          error: null,
          signedOutReason: null,
          revision,
        });
      }),
    );
  }

  async function retrySession(): Promise<void> {
    const address = walletAddress;
    if (address === null) return;
    const apiOrigin = deps.resolveApiOrigin();
    if (apiOrigin === null) {
      commit({ status: "unavailable", apiOrigin: null, error: null });
      return;
    }
    target = { apiOrigin, walletAddress: address };
    revision += 1;
    const retryRevision = revision;
    commit({
      status: "restoring",
      apiOrigin,
      userId: null,
      sessionPresent: false,
      error: null,
      revision: retryRevision,
    });
    await restore(retryRevision);
  }

  async function login(
    signal?: AbortSignal,
    options?: { readonly quiet?: boolean },
  ): Promise<void> {
    const signer = deps.signer;
    const targetAtStart = target;
    const operationRevision = revision;
    if (signer === null || targetAtStart === null || signal?.aborted === true) return;
    if (snapshot.status !== "signed-out") return;
    commit({
      status: "authorizing",
      signedOutReason: null,
      signOutNotice: "none",
      error: null,
    });
    // 引导已离开：立即放开本机使用，并以版本闸拦住迟到挑战、兑换和安全存储写入。
    const cancel = () => {
      if (operationRevision !== revision || snapshot.status !== "authorizing") return;
      revision += 1;
      commit({ status: "signed-out", error: null, sessionPresent: false });
    };
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      const next = await exchangeUserSession(
        deps,
        targetAtStart,
        signer,
        deps.now(),
        () => operationRevision === revision && walletAddress === targetAtStart.walletAddress,
      );
      // 兑换已返回：写入 / 清理 / 发布放在同一身份临界区，新的 restore 只能看到已清理后的结果。
      await withIdentityLock(targetAtStart, async () => {
        if (operationRevision !== revision) {
          revokeTokenInBackground(targetAtStart.apiOrigin, next.access.token);
          throw new UserSessionOperationError("superseded");
        }
        try {
          // 只交 refresh token + 元数据；access token 不落存储。
          await deps.store.write(targetAtStart, next.record);
        } catch {
          revokeTokenInBackground(targetAtStart.apiOrigin, next.access.token);
          throw new UserSessionOperationError("storage");
        }
        if (operationRevision !== revision) {
          await deps.store
            .removeIfTokenMatches(targetAtStart, next.record.refreshToken)
            .catch(() => false);
          revokeTokenInBackground(targetAtStart.apiOrigin, next.access.token);
          throw new UserSessionOperationError("superseded");
        }
        session = liveSessionOf(next);
        revision += 1;
        commit({
          status: "ready",
          userId: next.record.userId,
          sessionPresent: true,
          error: null,
          signedOutReason: null,
          revision,
        });
      });
    } catch (error) {
      if (error instanceof UserSessionOperationError && error.code === "superseded") return;
      if (operationRevision !== revision) return;
      // 主动取消不是故障：安静回到未登录，不留错误提示（Profile / Bot 都不该弹错误文案）。
      if (error instanceof UserSessionOperationError && error.code === "cancelled") {
        commit({ status: "signed-out", error: null, sessionPresent: false });
        return;
      }
      commit({
        status: "signed-out",
        error: options?.quiet === true ? null : errorKindOf(error),
        sessionPresent: false,
      });
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  async function signOut(): Promise<void> {
    const sessionAtStart = session;
    const targetAtStart = target;
    const operationRevision = revision;
    if (sessionAtStart === null || targetAtStart === null) return;
    commit({ signingOut: true, signOutNotice: "none", error: null });
    await withIdentityLock(targetAtStart, async () => {
      const outcome = await logoutUserSession(deps, targetAtStart, sessionAtStart.record);
      if (outcome.kind === "local-failed") {
        if (operationRevision !== revision) return;
        commit({ signingOut: false, signOutNotice: "local-failed", error: "storage" });
        return;
      }
      // 本机已删除该会话：无论期间是否切到别的身份，都要清这条身份的缓存。
      // 清理放在状态提交之后：活跃 observer 先看到 sessionPresent=false，不会拿旧 token 再取一次。
      if (operationRevision !== revision) {
        notifyCleared(targetAtStart, sessionAtStart.record);
        // 本机删除已经完成（旧 token 已不在设备上），远端撤销仍要后台尽力发起：
        // 否则这条 token 会在服务端一直有效到自然过期。不碰新身份、不 await。
        void revokeLiveQuietly(sessionAtStart);
        return;
      }
      session = null;
      revision += 1;
      const signedOutRevision = revision;
      commit({
        status: "signed-out",
        signedOutReason: "explicit",
        userId: null,
        sessionPresent: false,
        signingOut: false,
        signOutNotice: "none",
        error: null,
        revision: signedOutRevision,
      });
      notifyCleared(targetAtStart, sessionAtStart.record);
      revokeInBackground(sessionAtStart, signedOutRevision);
    });
  }

  async function revokeLiveQuietly(live: LiveUserSession): Promise<void> {
    try {
      await revokeLive(live);
    } catch {
      // 只影响远端；本机已退出。
    }
  }

  /** 远端撤销后台尽力：只有仍是同一次退出时才允许把失败反馈到界面。 */
  function revokeInBackground(live: LiveUserSession, revisionAtStart: number): void {
    let request: Promise<void>;
    try {
      request = revokeLive(live);
    } catch {
      if (revision === revisionAtStart) commit({ signOutNotice: "remote-unconfirmed" });
      return;
    }
    void request.then(
      () => undefined,
      (error: unknown) => {
        if (revision !== revisionAtStart) return;
        if (!isUnauthorizedUserApiError(error)) commit({ signOutNotice: "remote-unconfirmed" });
      },
    );
  }

  /** 明确失效：立即清内存并作废版本；本机条件删除后台执行（绝不无条件删新 token）。 */
  function invalidateSession(
    operationRevision: number,
    sessionAtStart: LiveUserSession,
    error: unknown,
  ): void {
    if (operationRevision !== revision || session !== sessionAtStart) return;
    const targetAtStart = target;
    session = null;
    revision += 1;
    const nextRevision = revision;
    commit({
      status: "signed-out",
      signedOutReason: signedOutReasonOf(error),
      userId: null,
      sessionPresent: false,
      signingOut: false,
      error: null,
      revision: nextRevision,
    });
    if (targetAtStart !== null) notifyCleared(targetAtStart, sessionAtStart.record);
    if (targetAtStart === null) return;
    const token = sessionAtStart.record.refreshToken;
    void deps.store.removeIfTokenMatches(targetAtStart, token).catch(() => {
      if (nextRevision === revision) commit({ error: "storage" });
    });
  }

  async function forgetWallet(address: string): Promise<void> {
    const normalized = normalizeUserWalletAddress(address);
    const wasBound = walletAddress === normalized;
    // 先作废内存身份与在途写入的发布资格，再等本机删除；远端后台撤销永不阻塞。
    if (wasBound) resetToIdle();
    const records = await clearUserWalletSessions(deps, normalized);
    // 移除 / 重置可能针对**非活跃**钱包：按每条被删记录的身份清缓存，不依赖当前 snapshot。
    for (const record of records) notifyCleared(record, record);
    revokeSessionsInBackground(deps, records, deps.now());
  }

  function notifyCleared(target: UserSessionTarget, record: UserSessionRecord): void {
    try {
      deps.onSessionCleared?.({
        apiOrigin: target.apiOrigin,
        walletAddress: target.walletAddress,
        userId: record.userId,
      });
    } catch {
      // 缓存清理失败不能反向影响本机退出 / 移除结果。
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => snapshot,
    bindWallet,
    login,
    retrySession,
    signOut,
    ...identityOperations,
    forgetWallet,
    readAccessToken: rotation.readAccessToken,
    refreshAfterRejection: rotation.refreshAfterRejection,
    favoriteSyncApi: (network) =>
      sessionBoundFavoriteSyncApi(network, {
        current: () => ({ session, revision }),
        apiForOrigin: deps.apiForOrigin,
        withAccess,
        invalidate: invalidateSession,
      }),
  };
}

function errorKindOf(error: unknown): UserSessionErrorKind {
  if (!(error instanceof UserSessionOperationError)) return userApiErrorKindOf(error);
  switch (error.code) {
    case "storage":
    case "signer":
    case "identity-mismatch":
      return error.code;
    default:
      return "unknown";
  }
}
