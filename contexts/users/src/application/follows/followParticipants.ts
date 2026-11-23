import type { PublicUser } from "../../domain/user.types";
import type { UserRepository } from "../../domain/userRepository";
import { publicProfile, requireUsername } from "../../domain/userRules";
import { getUserProfile } from "../profile/userProfiles";

/**
 * 关注的身份预检（关注图本身归 social，SIGLA-1933）：自己须已命名（否则 USERNAME_REQUIRED），
 * 对方须公开可见——已命名且未注销（否则 USER_NOT_FOUND）。读关注状态与改关注前都做。
 */
export async function requireFollowParticipants(
  repo: UserRepository,
  userId: string,
  targetId: string,
): Promise<void> {
  requireUsername(await getUserProfile(repo, userId));
  publicProfile(await getUserProfile(repo, targetId));
}

/** 关注列表的所有者须公开可见，否则 USER_NOT_FOUND。 */
export async function requireFollowListOwner(repo: UserRepository, userId: string): Promise<void> {
  publicProfile(await getUserProfile(repo, userId));
}

/** 关注列表对端的公开资料：只给「已命名 + 未注销」的用户，其余 ID 不出现（social 据此从列表里隐藏）。 */
export async function findFollowListUsers(
  repo: UserRepository,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, PublicUser>> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return new Map();
  const profiles = await repo.findNamedUsers(unique);
  return new Map(profiles.map((profile) => [profile.userId, publicProfile(profile)]));
}

/** 屏蔽目标预检：目标必须是公开可见（已命名且未注销）的用户，否则 USER_NOT_FOUND。 */
export async function requireBlockTarget(repo: UserRepository, targetId: string) {
  publicProfile(await getUserProfile(repo, targetId));
}
