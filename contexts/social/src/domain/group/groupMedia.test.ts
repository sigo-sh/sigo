import { describe, expect, it } from "vitest";

import {
  GROUP_MEDIA_URL_ALIGN_MS,
  GROUP_MEDIA_URL_TTL_MS,
  groupMediaObjectKey,
  groupMediaObjectKeyOfRef,
  groupMediaPublicMaxAgeSeconds,
  groupMediaRefOf,
  groupMediaSignable,
  groupMediaUrlExpiry,
} from "./groupMedia";

const GROUP = "grp_01JZ0000000000000000000000";
const CHANNEL = "ch_01JZ0000000000000000000001";
const UPLOAD = "01JZ0000000000000000000002";

describe("对象 key 与签名引用", () => {
  it("key 落在 group-media/<群>/<频道>/<上传> 前缀下，引用可以往返", () => {
    const key = groupMediaObjectKey(GROUP, CHANNEL, UPLOAD);
    expect(key).toBe(`group-media/${GROUP}/${CHANNEL}/${UPLOAD}`);
    const ref = groupMediaRefOf(GROUP, key);
    expect(ref).toBe(`${CHANNEL}/${UPLOAD}`);
    expect(groupMediaObjectKeyOfRef(GROUP, ref!)).toBe(key);
  });

  it("别的群的 key、畸形引用都不认", () => {
    const other = "grp_01JZ0000000000000000000009";
    expect(groupMediaRefOf(other, groupMediaObjectKey(GROUP, CHANNEL, UPLOAD))).toBeNull();
    for (const bad of [
      "",
      CHANNEL,
      `${CHANNEL}/${UPLOAD}/x`,
      `../${UPLOAD}`,
      `${CHANNEL}/not-a-ulid`,
      `ch_bad/${UPLOAD}`,
    ])
      expect(groupMediaObjectKeyOfRef(GROUP, bad)).toBeNull();
    expect(groupMediaObjectKeyOfRef("grp_bad", `${CHANNEL}/${UPLOAD}`)).toBeNull();
  });
});

describe("groupMediaUrlExpiry", () => {
  it("向上对齐到 10 分钟再加 1 小时：同一窗口内签出的过期时刻相同，有效期在 (60, 70] 分钟", () => {
    const hour = GROUP_MEDIA_URL_TTL_MS;
    const window = GROUP_MEDIA_URL_ALIGN_MS;
    const start = 1_800_000_000_000 - (1_800_000_000_000 % window);
    expect(groupMediaUrlExpiry(start)).toBe(start + window + hour);
    expect(groupMediaUrlExpiry(start + window - 1)).toBe(start + window + hour);
    expect(groupMediaUrlExpiry(start + window)).toBe(start + 2 * window + hour);
    for (const now of [start, start + 1, start + window - 1]) {
      const remaining = groupMediaUrlExpiry(now) - now;
      expect(remaining).toBeGreaterThan(hour);
      expect(remaining).toBeLessThanOrEqual(hour + window);
    }
  });
});

describe("groupMediaPublicMaxAgeSeconds", () => {
  it("最多 1 小时，且不超过签名剩余有效期", () => {
    const now = 1_800_000_000_000;
    expect(groupMediaPublicMaxAgeSeconds(now + 65 * 60_000, now)).toBe(3600);
    expect(groupMediaPublicMaxAgeSeconds(now + 90_500, now)).toBe(90);
    expect(groupMediaPublicMaxAgeSeconds(now - 1, now)).toBe(0);
  });
});

describe("groupMediaSignable", () => {
  const visible = {
    visibility: "public",
    audience: "members",
    moderation: "visible",
    deleted: false,
  } as const;

  it("公开群 + 全体成员频道 + visible + 未删 才签公开 URL", () => {
    expect(groupMediaSignable(visible)).toBe(true);
  });

  it.each([
    ["私密群", { visibility: "private" }],
    ["staff 频道", { audience: "staff" }],
    ["待审（held）", { moderation: "held" }],
    ["已移除（removed）", { moderation: "removed" }],
    ["已删除", { deleted: true }],
  ] as const)("%s 不签", (_label, override) => {
    expect(groupMediaSignable({ ...visible, ...override })).toBe(false);
  });
});
