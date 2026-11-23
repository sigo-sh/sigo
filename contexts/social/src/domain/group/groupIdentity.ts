// 群与频道的标识（ADR-0278 / ADR-0279）：群 ID 与 HL 无关，`grp_` + ULID，同时是 SocialGroup DO 名；
// 频道 ID `ch_` + ULID，只在群内唯一有意义。Worker 先验形状再 `getByName`，畸形名字不能实例化 DO。

import { GROUP_NAME_MAX_LENGTH } from "../socialRules";

const ULID_BODY = "[0-9A-HJKMNP-TV-Z]{26}";

export const GROUP_ID_PREFIX = "grp_";
export const CHANNEL_ID_PREFIX = "ch_";
export const GROUP_ID_PATTERN = new RegExp(`^${GROUP_ID_PREFIX}${ULID_BODY}$`);
export const CHANNEL_ID_PATTERN = new RegExp(`^${CHANNEL_ID_PREFIX}${ULID_BODY}$`);
/** 客户端消息幂等键（`clientMessageId`）：ULID。 */
export const CLIENT_MESSAGE_ID_PATTERN = new RegExp(`^${ULID_BODY}$`);

export function isGroupId(value: string): boolean {
  return GROUP_ID_PATTERN.test(value);
}

export function isGroupChannelId(value: string): boolean {
  return CHANNEL_ID_PATTERN.test(value);
}

export function groupIdOf(ulid: string): string {
  return GROUP_ID_PREFIX + ulid;
}

export function groupChannelIdOf(ulid: string): string {
  return CHANNEL_ID_PREFIX + ulid;
}

// 控制字符与零宽字符不进群名：列表里看不见、却能把两个群名做成「看起来一样」。
// eslint-disable-next-line no-control-regex -- 就是要匹配控制字符
const INVISIBLE = /[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/u;

/** 群名规范化：去首尾空白、拒不可见字符、1–40 字（按码点计）。不合法 = null。保护词比对归 SIGLA-2304。 */
export function normalizeGroupName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  if (INVISIBLE.test(name)) return null;
  const length = [...name].length;
  return length >= 1 && length <= GROUP_NAME_MAX_LENGTH ? name : null;
}

/** 群简介上限（SIGLA-2329，设计稿「≤ 300 字」）：按码点计。 */
export const GROUP_DESCRIPTION_MAX_LENGTH = 300;

// 简介允许换行（`\n`），其余控制字符与零宽字符照群名一样拒。
const DESCRIPTION_INVISIBLE =
  // eslint-disable-next-line no-control-regex -- 就是要匹配控制字符
  /[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/u;

/**
 * 群简介规范化：去首尾空白；空串 = 清空（null）；超长 / 含不可见字符 = 不合法（`invalid`）。
 * 返回 `{ ok: false }` 由调用方映射成 `INVALID_DESCRIPTION`。
 */
export function normalizeGroupDescription(
  raw: unknown,
): { readonly ok: true; readonly description: string | null } | { readonly ok: false } {
  if (raw === null) return { ok: true, description: null };
  if (typeof raw !== "string") return { ok: false };
  const description = raw.trim();
  if (description === "") return { ok: true, description: null };
  if (DESCRIPTION_INVISIBLE.test(description)) return { ok: false };
  return [...description].length <= GROUP_DESCRIPTION_MAX_LENGTH
    ? { ok: true, description }
    : { ok: false };
}

/**
 * 群图标的读路径（相对 API origin，SIGLA-2329）：按图标版本 ID 寻址，换图标换 ID，响应可永久公开缓存。
 * `iconId` 为 null = 没上传（壳显示默认人群图标 / 币种图标）。
 */
export function groupIconPath(groupId: string, iconId: string | null): string | null {
  return iconId === null ? null : `/api/social/v1/groups/${groupId}/icon/${iconId}`;
}

/** 群图标在 R2 里的 key（与群图片同桶，前缀分开）。 */
export function groupIconObjectKey(groupId: string, iconId: string): string {
  return `group-icons/${groupId}/${iconId}`;
}
