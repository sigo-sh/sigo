import type { ProfileUpdate, UsernameAvailability, UserProfile } from "../../domain/user.types";
import { UserApiError } from "../../domain/userApiError";
import { UserSessionOperationError } from "../../domain/userSessionError";
import type { UserApi } from "../ports";
import { isSessionRejection } from "./liveSessionRotation";
import type { LiveUserSession } from "./liveUserSession";
import {
  checkUsernameAvailabilityForSession,
  readOwnUserProfile,
  setOwnAvatarForSession,
  setOwnUsernameForSession,
  updateOwnProfileForSession,
} from "./userSession";
import type {
  UserProfileCheck,
  UserSessionController,
  UserSessionControllerDeps,
} from "./userSession.types";

/**
 * 绑在**发起时那条会话**上的本人资料 / 关注读写（controller 的一块内聚子模块）：经 `withAccess` 带 access 调用，
 * 结果回来时会话已换 ⇒ `superseded`；401 / 身份错配 ⇒ 请 controller 结束发起它的那条会话。
 */
export interface SessionIdentityOperationsContext {
  readonly deps: UserSessionControllerDeps;
  readonly current: () => { readonly session: LiveUserSession | null; readonly revision: number };
  readonly withAccess: <T>(
    live: LiveUserSession,
    run: (accessToken: string) => Promise<T>,
  ) => Promise<T>;
  readonly invalidate: (operationRevision: number, live: LiveUserSession, error: unknown) => void;
}

export type SessionIdentityOperations = Pick<
  UserSessionController,
  | "readProfile"
  | "readProfileForCheck"
  | "updateProfile"
  | "setAvatar"
  | "setUsername"
  | "checkUsernameAvailability"
  | "getFollowing"
  | "followUser"
  | "unfollowUser"
  | "getBlock"
  | "blockUser"
  | "unblockUser"
>;

export function createSessionIdentityOperations(
  context: SessionIdentityOperationsContext,
): SessionIdentityOperations {
  const { deps, current, withAccess, invalidate } = context;

  function isCurrent(operationRevision: number, sessionAtStart: LiveUserSession): boolean {
    const now = current();
    return now.revision === operationRevision && now.session === sessionAtStart;
  }

  function requireCurrent(operationRevision: number, sessionAtStart: LiveUserSession): void {
    if (!isCurrent(operationRevision, sessionAtStart))
      throw new UserSessionOperationError("superseded");
  }

  async function readProfileForCheck(): Promise<UserProfileCheck> {
    try {
      return { status: "read", profile: await readProfile() };
    } catch (error) {
      if (isSessionRejection(error)) return { status: "sessionExpired" };
      return { status: "failed" };
    }
  }

  async function readProfile(): Promise<UserProfile> {
    const { session: sessionAtStart, revision: operationRevision } = current();
    if (sessionAtStart === null) throw new UserSessionOperationError("not-authenticated");
    try {
      const profile = await withAccess(sessionAtStart, (accessToken) =>
        readOwnUserProfile(deps, sessionAtStart.record, accessToken),
      );
      requireCurrent(operationRevision, sessionAtStart);
      return profile;
    } catch (error) {
      if (isSessionRejection(error) && isCurrent(operationRevision, sessionAtStart))
        invalidate(operationRevision, sessionAtStart, error);
      throw error;
    }
  }

  async function updateProfile(update: ProfileUpdate): Promise<UserProfile> {
    return runIdentityWrite((sessionAtStart, accessToken, operationRevision) =>
      updateOwnProfileForSession(deps, sessionAtStart.record, accessToken, update, () =>
        isCurrent(operationRevision, sessionAtStart),
      ),
    );
  }

  async function setAvatar(image: Blob | null): Promise<UserProfile> {
    return runIdentityWrite((sessionAtStart, accessToken, operationRevision) =>
      setOwnAvatarForSession(deps, sessionAtStart.record, accessToken, image, () =>
        isCurrent(operationRevision, sessionAtStart),
      ),
    );
  }

  async function setUsername(username: string): Promise<UserProfile> {
    return runIdentityWrite((sessionAtStart, accessToken, operationRevision) =>
      setOwnUsernameForSession(deps, sessionAtStart.record, accessToken, username, () =>
        isCurrent(operationRevision, sessionAtStart),
      ),
    );
  }

  async function checkUsernameAvailability(username: string): Promise<UsernameAvailability> {
    return runIdentityWrite((sessionAtStart, accessToken, operationRevision) =>
      checkUsernameAvailabilityForSession(deps, sessionAtStart.record, accessToken, username, () =>
        isCurrent(operationRevision, sessionAtStart),
      ),
    );
  }

  async function runIdentityWrite<T>(
    run: (session: LiveUserSession, accessToken: string, operationRevision: number) => Promise<T>,
  ): Promise<T> {
    const { session: sessionAtStart, revision: operationRevision } = current();
    if (sessionAtStart === null) throw new UserSessionOperationError("not-authenticated");
    try {
      return await withAccess(sessionAtStart, (accessToken) =>
        run(sessionAtStart, accessToken, operationRevision),
      );
    } catch (error) {
      if (isSessionRejection(error) && isCurrent(operationRevision, sessionAtStart))
        invalidate(operationRevision, sessionAtStart, error);
      throw error;
    }
  }

  /** 关系类写读（关注 / 屏蔽）：`selfCode` 非空 = 写操作，对自己直接拒绝。 */
  function runRelation<T>(
    userId: string,
    selfCode: "SELF_FOLLOW" | "SELF_BLOCK" | null,
    call: (api: UserApi, accessToken: string) => Promise<T>,
  ) {
    return runIdentityWrite(async (atStart, accessToken, operationRevision) => {
      if (selfCode !== null && userId === atStart.record.userId)
        throw new UserApiError("validation", { serverCode: selfCode });
      const api: UserApi = deps.apiForOrigin(atStart.record.apiOrigin);
      const result = await call(api, accessToken);
      requireCurrent(operationRevision, atStart);
      return result;
    });
  }

  return {
    readProfile,
    readProfileForCheck,
    updateProfile,
    setAvatar,
    setUsername,
    checkUsernameAvailability,
    getFollowing: (userId) => runRelation(userId, null, (api, t) => api.getFollowing(t, userId)),
    followUser: (userId) =>
      runRelation(userId, "SELF_FOLLOW", (api, t) => api.followUser(t, userId)),
    unfollowUser: (userId) =>
      runRelation(userId, "SELF_FOLLOW", (api, t) => api.unfollowUser(t, userId)),
    getBlock: (userId) => runRelation(userId, null, (api, t) => api.getBlock(t, userId)),
    blockUser: (userId) => runRelation(userId, "SELF_BLOCK", (api, t) => api.blockUser(t, userId)),
    unblockUser: (userId) =>
      runRelation(userId, "SELF_BLOCK", (api, t) => api.unblockUser(t, userId)),
  };
}
