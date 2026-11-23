import type { UserProfile } from "../../domain/user.types";
import { UserError } from "../../domain/userError";
import type { UserRepository } from "../../domain/userRepository";
import { AVATAR_MAX_BYTES, sniffAvatarImage } from "../../domain/userRules";
import type { AvatarStore } from "../ports";
import { getUserProfile } from "./userProfiles";

const EXTENSION = { jpeg: "jpg", png: "png", webp: "webp" } as const;
const CONTENT_TYPE = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp" } as const;

/**
 * 上传头像：魔数校验（Content-Type 不算数）→ 先写新对象 → 再写库 → 最后删旧对象。
 * 库写失败时清掉刚写的新对象，保证库永不指向不存在的对象。
 */
export async function uploadUserAvatar(
  repo: UserRepository,
  store: AvatarStore,
  userId: string,
  bytes: Uint8Array,
  now: number,
): Promise<UserProfile> {
  if (bytes.byteLength === 0) throw new UserError("VALIDATION_ERROR");
  if (bytes.byteLength > AVATAR_MAX_BYTES) throw new UserError("PAYLOAD_TOO_LARGE");
  const type = sniffAvatarImage(bytes);
  if (type === null) throw new UserError("UNSUPPORTED_IMAGE_TYPE");
  // 先确认用户存在，避免给不存在的用户写孤儿对象。
  await getUserProfile(repo, userId);
  const key = `avatars/${userId}/${crypto.randomUUID()}.${EXTENSION[type]}`;
  await store.put(key, bytes, CONTENT_TYPE[type]);
  let previous: string | null;
  try {
    previous = await repo.replaceAvatar(userId, key, new Date(now).toISOString());
  } catch (error) {
    await store.delete(key).catch(() => undefined);
    throw error;
  }
  // 旧对象删失败不影响结果（已不可达，留给 deleteAllFor 兜底）。
  if (previous !== null) await store.delete(previous).catch(() => undefined);
  return getUserProfile(repo, userId);
}

/** 回默认头像并删除上传对象；重复调用幂等。 */
export async function removeUserAvatar(
  repo: UserRepository,
  store: AvatarStore,
  userId: string,
  now: number,
): Promise<UserProfile> {
  const previous = await repo.replaceAvatar(userId, null, new Date(now).toISOString());
  if (previous !== null) await store.delete(previous).catch(() => undefined);
  return getUserProfile(repo, userId);
}
