import type {
  AvatarKind,
  PublicUser,
  PublicUserCard,
  PublicUserProfile,
  UserAvatar,
  UserCardRecord,
  UserProfile,
} from "./user.types";
import { UserError } from "./userError";

export const DAY_MS = 86_400_000;
export const CHALLENGE_TTL_MS = 300_000;
/** web / desktop 电脑设备会话的寿命（= 设备 agent 有效期，ADR-0207 §5 / ADR-0249 §3）：刷新不延长，只由手机签名续期延长。 */
export const COMPUTER_SESSION_TTL_MS = 30 * DAY_MS;
/** mobile 用户会话的闲置过期（ADR-0249）：登录与每次刷新都把会话到期时间设为「现在 + 90 天」，无绝对上限。 */
export const IDLE_EXPIRY_MS = 90 * DAY_MS;
/** access token 寿命（ADR-0249）：只在客户端内存，过期后用 refresh token 轮换。 */
export const ACCESS_TOKEN_TTL_MS = 3_600_000;
/**
 * refresh token 重用宽限（ADR-0249 §2）：换掉后不到这么久又出现 = 网络重试，再签一对；到点及以后 = 判被盗。
 */
export const REFRESH_REUSE_GRACE_MS = 60_000;
/**
 * 重用检测证据的保留期（ADR-0249 §2）：退役 refresh 与已结束会话都只留这么久。更早退役的 refresh 再出现按
 * `SESSION_INVALID` 处理而不判被盗；结束超过这么久的会话行由维护清理删除（之后它的 refresh 同样回 `SESSION_INVALID`）。
 */
export const REUSE_EVIDENCE_RETENTION_MS = 30 * DAY_MS;
/** 会话 token 原文 = 32 字节随机数的 base64url（无填充）。 */
export const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const USERNAME_COOLDOWN_MS = 14 * DAY_MS;
export const USERNAME_HOLD_MS = 30 * DAY_MS;
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
/** 预设头像集合：只剩默认头像（SIGLA-1935）；个性化头像走上传。 */
export const AVATAR_CHOICES = ["default"] as const;
export type AvatarChoice = (typeof AVATAR_CHOICES)[number];
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
/** 头像输出边长上限：居中方裁后缩到 512px（原图更小则不放大）。 */
export const AVATAR_OUTPUT_SIZE = 512;

/** 居中方裁的源矩形与输出边长；纯几何，两壳共用（输入为处理时的真实宽高）。 */
export function squareCrop(width: number, height: number) {
  const side = Math.min(width, height);
  return {
    sx: (width - side) / 2,
    sy: (height - side) / 2,
    side,
    output: Math.min(side, AVATAR_OUTPUT_SIZE),
  };
}
const RESERVED_USERNAMES = new Set([
  "admin",
  "api",
  "sigla",
  "official",
  "root",
  "support",
  "system",
]);

/**
 * 用户名输入的判定结果。`ok: false` 带原因，只为客户端提示更具体；
 * 服务端仍然只有 `VALIDATION_ERROR` 一个错误码（`normalizeUsername` 委托本函数，拒绝集合不变）。
 */
export type UsernameInputCheck =
  | { readonly ok: true; readonly username: string }
  | { readonly ok: false; readonly issue: "tooShort" | "tooLong" | "invalidCharacters" };

const USERNAME_CHARACTERS = /^[a-zA-Z0-9]+$/;

export function checkUsernameInput(input: string): UsernameInputCheck {
  // 长度按 UTF-16 码元计，与旧正则 `{3,20}` 的判定口径一致。
  if (input.length < USERNAME_MIN_LENGTH) return { ok: false, issue: "tooShort" };
  if (input.length > USERNAME_MAX_LENGTH) return { ok: false, issue: "tooLong" };
  if (!USERNAME_CHARACTERS.test(input)) return { ok: false, issue: "invalidCharacters" };
  return { ok: true, username: input.toLowerCase() };
}

export function normalizeUsername(input: string): string {
  const check = checkUsernameInput(input);
  if (!check.ok) throw new UserError("VALIDATION_ERROR");
  return check.username;
}

export function isReservedUsername(username: string): boolean {
  return RESERVED_USERNAMES.has(username);
}

export const DEFAULT_AVATAR: UserAvatar = { kind: "preset", id: "default" };

/**
 * 存储（`avatar_kind` + `avatar_key`）→ 对客户端的头像。上传头像的 URL 由 `urlOf` 按公开媒体 origin 拼；
 * 未知的预设 key 回落默认头像。
 */
export function userAvatarOf(
  kind: AvatarKind,
  key: string,
  urlOf: (key: string) => string,
): UserAvatar {
  return kind === "upload" ? { kind: "upload", url: urlOf(key) } : DEFAULT_AVATAR;
}

export type AvatarImageType = "jpeg" | "png" | "webp";

/** 按魔数判定头像图片类型（不信 Content-Type）；非 JPG / PNG / WebP 返回 null。 */
export function sniffAvatarImage(bytes: Uint8Array): AvatarImageType | null {
  const at = (offset: number, ...expected: number[]) =>
    expected.every((value, index) => bytes[offset + index] === value);
  if (at(0, 0xff, 0xd8, 0xff)) return "jpeg";
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  // RIFF....WEBP
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  return null;
}

/** 昵称校验的细分原因：客户端据此给具体提示，服务端仍只回 VALIDATION_ERROR。 */
export type DisplayNameViolation =
  "EMPTY" | "TOO_LONG" | "NOT_NFC" | "SURROUNDING_WHITESPACE" | "INVALID_CHARACTER";

/** 公开昵称的校验规则（1–40 Unicode code points、NFC、无首尾空白、控制字符/孤立代理拒绝）。 */
export function displayNameViolation(value: string): DisplayNameViolation | null {
  if (value !== value.normalize("NFC")) return "NOT_NFC";
  if (value !== value.trim()) return "SURROUNDING_WHITESPACE";
  const codePoints = [...value].length;
  if (codePoints < 1) return "EMPTY";
  if (codePoints > 40) return "TOO_LONG";
  if (/\p{Cs}/u.test(value)) return "INVALID_CHARACTER";
  // ZWJ/ZWNJ 用于 emoji 和自然语言连接；只在控制字符检查中豁免，保留原文与长度。
  if (/[\p{Cc}\p{Cf}]/u.test(value.replace(/[\u200c\u200d]/g, ""))) return "INVALID_CHARACTER";
  return null;
}

export function validateDisplayName(value: string | null): void {
  if (value === null) return;
  if (displayNameViolation(value) !== null) throw new UserError("VALIDATION_ERROR");
}

export const BIO_MAX_LENGTH = 160;

/** 简介校验并归一：先 trim；空串 / 纯空白 = 未填（NULL）；按 Unicode code point 计长（trim 后），与库 CHECK 的 `length()` 口径一致。 */
export function normalizeBio(value: string | null): string | null {
  const trimmed = value?.trim() ?? "";
  if (trimmed === "") return null;
  if ([...trimmed].length > BIO_MAX_LENGTH) throw new UserError("VALIDATION_ERROR");
  return trimmed;
}

/** 简介输入原文 → 提交值：trim 后空 = 清空（null）。两壳编辑器共用，口径同 `normalizeBio`。 */
export function bioDraftValue(input: string): string | null {
  const trimmed = input.trim();
  return trimmed === "" ? null : trimmed;
}

/** 简介草稿是否超长（trim 后按 code point 计）；编辑器据此拦提交。 */
export function bioDraftTooLong(input: string): boolean {
  const value = bioDraftValue(input);
  return value !== null && [...value].length > BIO_MAX_LENGTH;
}

export function requireUsername(user: UserProfile): void {
  if (user.username === null) throw new UserError("USERNAME_REQUIRED");
}

/**
 * 是否公开可见（已命名）：未命名用户既不能关注别人（USERNAME_REQUIRED），自己的公开关注列表也回
 * USER_NOT_FOUND——客户端据此不去查一个必然 404 的列表。
 */
export function isPubliclyVisible(user: UserProfile): boolean {
  return user.username !== null;
}

export function publicProfile(user: UserProfile): PublicUser {
  if (user.username === null) throw new UserError("USER_NOT_FOUND");
  return {
    userId: user.userId,
    username: user.username,
    displayName: user.displayName,
    avatar: user.avatar,
    followerCount: user.followerCount,
    followingCount: user.followingCount,
  };
}

/** 个人主页公开资料：地址只在「公开交易表现」打开时带出，关闭时字段不存在（ADR-0247 决策 3）。 */
export function publicUserProfile(user: UserProfile): PublicUserProfile {
  return {
    ...publicProfile(user),
    bio: user.bio,
    joinedAt: user.createdAt,
    ...(user.showTradingStats ? { walletAddress: user.walletAddress } : {}),
  };
}

/**
 * 持久化记录 → 公开卡片。已注销用户（`deactivated_at` 非空）资料隐藏：用户名、昵称清空，头像回默认，徽章摘掉，
 * 社交侧据 `deactivated` 显示「已注销用户」（ADR-0235 决策 5）。
 */
export function publicUserCard(record: UserCardRecord): PublicUserCard {
  if (record.deactivatedAt !== null) {
    return {
      userId: record.userId,
      username: null,
      displayName: null,
      avatarKind: "preset",
      avatarKey: "default",
      badge: "none",
      deactivated: true,
    };
  }
  return {
    userId: record.userId,
    username: record.username,
    displayName: record.displayName,
    avatarKind: record.avatarKind,
    avatarKey: record.avatarKey,
    badge: record.badge,
    deactivated: false,
  };
}
