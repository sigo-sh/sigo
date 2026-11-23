import { isUnauthorizedUserApiError, UserApiError } from "../../domain/userApiError";
import type { UserSessionRecord, UserSessionTarget } from "../../domain/userSession";
import { UserSessionOperationError } from "../../domain/userSessionError";
import {
  liveSessionOf,
  refreshOnce,
  restoredLiveSession,
  usableAccessToken,
  type LiveUserSession,
} from "./liveUserSession";
import { refreshUserSessionRecord } from "./userSession";
import type { UserSessionControllerDeps, UserSignedOutReason } from "./userSession.types";

/**
 * 活会话的 access 取用与 refresh 轮换（ADR-0249 §2 / §4）——controller 的一块内聚子模块：只经 `current()` 现读
 * controller 的会话与版本，经 `invalidate` 请 controller 结束会话；不持有自己的会话状态。
 *
 * 不变量：
 * 1. **refresh 的出示源是存储里最新的那枚**：同一身份的「读最新记录 → 刷新 → 写回」在 `refreshLock` 里串行
 *    （web 多标签共用一份记录），别的执行上下文已轮换就采用它写回的记录，不重放已换掉的 refresh；
 * 2. **轮换结果写回发起时那条身份的记录**：途中换了身份 / 退出，结果不换上内存、不发布给新身份；
 *    若那条身份的记录仍是出示的那枚就写回（不撤销——撤销会把那条身份的会话一起结束），已被删就丢弃。
 */
export interface LiveSessionRotationContext {
  readonly deps: UserSessionControllerDeps;
  readonly current: () => { readonly session: LiveUserSession | null; readonly revision: number };
  /** controller 的同一身份「读存储 → 发布 / 写存储 → 发布」临界区（本进程）。 */
  readonly withIdentityLock: <T>(at: UserSessionTarget, task: () => Promise<T>) => Promise<T>;
  /** 明确失效：只在 `live` 仍是 `operationRevision` 时的当前会话才清（controller 自行核对）。 */
  readonly invalidate: (operationRevision: number, live: LiveUserSession, error: unknown) => void;
}

/** 恢复时刷新的结局：`ready` 可发布；`rejected` 服务端明确拒（记录已删）；`superseded` 途中换了身份。 */
export type RestoredLiveSession =
  | { readonly kind: "ready"; readonly live: LiveUserSession }
  | { readonly kind: "rejected"; readonly error: unknown }
  | { readonly kind: "superseded" };

export function createLiveSessionRotation(context: LiveSessionRotationContext) {
  const { deps, current, withIdentityLock } = context;

  /** 跨执行上下文串行同一身份的刷新；没注入锁（单进程）就直接执行。 */
  function withRefreshLock<T>(at: UserSessionTarget, task: () => Promise<T>): Promise<T> {
    const lock = deps.refreshLock;
    return lock === undefined ? task() : lock(`${at.apiOrigin}|${at.walletAddress}`, task);
  }

  /** 存储里这条身份最新的记录：别的执行上下文已轮换（同一用户、不同 refresh）就采用它，否则仍用内存里的。 */
  async function latestRecordOf(record: UserSessionRecord): Promise<UserSessionRecord> {
    const stored = await deps.store.read(targetOf(record)).catch(() => null);
    return stored !== null &&
      stored.userId === record.userId &&
      stored.refreshToken !== record.refreshToken
      ? stored
      : record;
  }

  /**
   * 重启 / 切回时用 refresh token 静默恢复。调用方已持有该身份的刷新锁与身份临界区（不能再进 `rotateLive`）。
   * 服务端拒绝 ⇒ 清这条记录、`rejected`；临时失败（离线等）⇒ 仍按本机记录恢复，access 留空，第一个请求时再刷新；
   * 途中换了身份 ⇒ 新的一对写回发起身份自己的记录、不撤销，`superseded`。
   */
  async function restoreLive(
    atStart: UserSessionTarget,
    record: UserSessionRecord,
    operationRevision: number,
  ): Promise<RestoredLiveSession> {
    let next;
    try {
      next = await refreshUserSessionRecord(deps, record, deps.now());
    } catch (error) {
      if (operationRevision !== current().revision) return { kind: "superseded" };
      if (!isSessionRejection(error)) return { kind: "ready", live: restoredLiveSession(record) };
      await deps.store.removeIfTokenMatches(atStart, record.refreshToken).catch(() => false);
      return { kind: "rejected", error };
    }
    if (operationRevision !== current().revision) {
      await writeRotatedIfStillHeld(atStart, record, next.record);
      return { kind: "superseded" };
    }
    await writeRotated(atStart, record, next.record);
    return { kind: "ready", live: liveSessionOf(next) };
  }

  /**
   * 轮换出的 refresh token 写回本机。失败不作废内存里的新一对（本次运行照常可用，下次轮换再写回），
   * 但要删掉本机那枚已被换掉的旧 refresh：留着它，冷启动超过 60 秒宽限后重放会被服务端判被盗、整条会话作废，
   * 正主看到的是误报的安全退出（ADR-0249 §2）。删掉后下次重启只是普通的未登录。删也失败则无能为力。
   */
  async function writeRotated(
    at: UserSessionTarget,
    replaced: UserSessionRecord,
    record: UserSessionRecord,
  ): Promise<void> {
    try {
      await deps.store.write(at, record);
    } catch {
      await deps.store.removeIfTokenMatches(at, replaced.refreshToken).catch(() => false);
    }
  }

  /**
   * 途中换了身份时的写回：发起身份的记录仍持有出示的那枚 refresh 才写（切走的钱包切回来还能静默恢复）；
   * 记录已被退出 / 失效删掉就丢弃这一对（不复活已删的会话）。
   */
  async function writeRotatedIfStillHeld(
    at: UserSessionTarget,
    replaced: UserSessionRecord,
    record: UserSessionRecord,
  ): Promise<void> {
    const stored = await deps.store.read(at).catch(() => null);
    if (stored?.refreshToken === replaced.refreshToken) await writeRotated(at, replaced, record);
  }

  /**
   * 一次轮换：跨上下文刷新锁内采用最新记录 → 换出新的一对 → 身份临界区里核对仍是这条会话、这一版 → 写回 refresh →
   * 换上内存 access。途中换了身份 / 退出 ⇒ 不换上内存（`superseded`），写回规则见 `writeRotatedIfStillHeld`。
   */
  function rotateLive(live: LiveUserSession): Promise<string> {
    const revisionAtStart = current().revision;
    const at = targetOf(live.record);
    return withRefreshLock(at, async () => {
      const source = await latestRecordOf(live.record);
      const next = await refreshUserSessionRecord(deps, source, deps.now());
      return withIdentityLock(at, async () => {
        const stillCurrent = () => {
          const now = current();
          return now.session === live && now.revision === revisionAtStart;
        };
        if (!stillCurrent()) {
          await writeRotatedIfStillHeld(at, source, next.record);
          throw new UserSessionOperationError("superseded");
        }
        await writeRotated(at, source, next.record);
        if (!stillCurrent()) throw new UserSessionOperationError("superseded");
        live.record = next.record;
        live.access = next.access;
        return next.access.token;
      });
    });
  }

  /** 可直接用的 access token；过期 / 快过期 ⇒ 单飞刷新。 */
  function accessTokenFor(live: LiveUserSession): Promise<string> {
    const token = usableAccessToken(live, deps.now());
    return token === null ? refreshOnce(live, () => rotateLive(live)) : Promise.resolve(token);
  }

  /** `rejected` 被服务端拒（401）后：别人已经换出新的就直接用，否则单飞刷新。 */
  function accessTokenAfterRejection(live: LiveUserSession, rejected: string): Promise<string> {
    const token = usableAccessToken(live, deps.now());
    return token !== null && token !== rejected
      ? Promise.resolve(token)
      : refreshOnce(live, () => rotateLive(live));
  }

  /** 带 access token 调一次；401 ⇒ 刷新一次再重试一次。刷新失败的错误原样抛给调用方判定。 */
  async function withAccess<T>(
    live: LiveUserSession,
    run: (accessToken: string) => Promise<T>,
  ): Promise<T> {
    const token = await accessTokenFor(live);
    try {
      return await run(token);
    } catch (error) {
      // 发起它的会话已不是当前会话：旧 401 原样交回，不替旧会话刷新。
      if (!isUnauthorizedUserApiError(error) || current().session !== live) throw error;
      return run(await accessTokenAfterRejection(live, token));
    }
  }

  /** 会话外的请求方（Bot / 推送 / 待签等）取当前 access token；过期则刷新。会话失效 ⇒ 清会话后抛错。 */
  async function readAccessToken(): Promise<string> {
    const { session: live, revision: operationRevision } = current();
    if (live === null) throw new UserSessionOperationError("not-authenticated");
    try {
      const token = await accessTokenFor(live);
      const now = current();
      if (now.revision !== operationRevision || now.session !== live)
        throw new UserSessionOperationError("superseded");
      return token;
    } catch (error) {
      if (isSessionRejection(error)) context.invalidate(operationRevision, live, error);
      throw error;
    }
  }

  /**
   * 会话外的请求被服务端拒（401 / WS 4001）后刷新一次：`true` = 换出了新的 access（会话仍在，可重试），
   * `false` = 会话已明确失效并已清理。临时失败原样抛出（不据此清会话）。
   */
  async function refreshAfterRejection(): Promise<boolean> {
    const { session: live, revision: operationRevision } = current();
    if (live === null) return false;
    try {
      await refreshOnce(live, () => rotateLive(live));
      return true;
    } catch (error) {
      if (!isSessionRejection(error)) throw error;
      context.invalidate(operationRevision, live, error);
      return false;
    }
  }

  /**
   * 结束会话要用 access token：内存里的还能用就直接用，否则用 refresh token 现换一对（不写回、不进临界区——
   * 本机已删，这一对只为撤销而生）。
   */
  async function revokeLive(live: LiveUserSession): Promise<void> {
    const accessToken =
      usableAccessToken(live, deps.now()) ??
      (await refreshUserSessionRecord(deps, live.record, deps.now())).access.token;
    await deps.apiForOrigin(live.record.apiOrigin).revokeSession(accessToken);
  }

  /** 后台尽力撤销一条 token（按 origin）；失败只影响远端，不抛给本机流程。 */
  function revokeTokenInBackground(apiOrigin: string, accessToken: string): void {
    let request: Promise<void>;
    try {
      request = deps.apiForOrigin(apiOrigin).revokeSession(accessToken);
    } catch {
      return;
    }
    void request.catch(() => undefined);
  }

  return {
    withRefreshLock,
    restoreLive,
    withAccess,
    readAccessToken,
    refreshAfterRejection,
    revokeLive,
    revokeTokenInBackground,
  };
}

function targetOf(record: UserSessionRecord): UserSessionTarget {
  return { apiOrigin: record.apiOrigin, walletAddress: record.walletAddress };
}

/** 服务端明确拒了这条会话（401）或本人响应身份错配：会话据此结束；其余是临时失败。 */
export function isSessionRejection(error: unknown): boolean {
  return isUnauthorizedUserApiError(error) || isIdentityMismatch(error);
}

/** 明确失效的原因：刷新收到 `SESSION_EXPIRED` ⇒ `expired`，服务端判被盗 ⇒ `compromised`，其余 ⇒ `invalid`。 */
export function signedOutReasonOf(error: unknown): UserSignedOutReason {
  if (error instanceof UserApiError && error.serverCode === "SESSION_EXPIRED") return "expired";
  return error instanceof UserApiError && error.serverCode === "SESSION_COMPROMISED"
    ? "compromised"
    : "invalid";
}

function isIdentityMismatch(error: unknown): boolean {
  return error instanceof UserSessionOperationError && error.code === "identity-mismatch";
}
