import { describe, expect, it } from "vitest";

import {
  DEFAULT_OWNER_STORAGE_HARD_CAP_MB,
  OWNER_STORAGE_HARD_CAP_MAX_MB,
  ownerStorageFull,
  ownerStorageHardCapBytesOf,
} from "./ownerStorageCap";

const MB = 1024 * 1024;
const WARN_2G = 2_048 * MB;

describe("ownerStorageHardCapBytesOf（ADR-0328 §4）", () => {
  it("缺键 / 读失败 / 形状不对 → 缺省 6 GB", () => {
    expect(DEFAULT_OWNER_STORAGE_HARD_CAP_MB).toBe(6_144);
    for (const raw of [null, undefined, "x", {}, { v: 2, hardCapMb: 4_096 }, { v: 1 }]) {
      expect(ownerStorageHardCapBytesOf(raw, WARN_2G)).toBe(6_144 * MB);
    }
  });

  it("合法值照用：告警线 < 硬上限 ≤ 8 GB", () => {
    expect(ownerStorageHardCapBytesOf({ v: 1, hardCapMb: 4_096 }, WARN_2G)).toBe(4_096 * MB);
    expect(ownerStorageHardCapBytesOf({ v: 1, hardCapMb: 8_192 }, WARN_2G)).toBe(8_192 * MB);
    expect(OWNER_STORAGE_HARD_CAP_MAX_MB).toBe(8_192);
  });

  it("不过校验回退缺省：不高于告警线、超过 8 GB、非整数", () => {
    for (const hardCapMb of [2_048, 1_000, 8_193, 10_240, 4_096.5, 0, -1]) {
      expect(ownerStorageHardCapBytesOf({ v: 1, hardCapMb }, WARN_2G)).toBe(6_144 * MB);
    }
  });

  it("告警线被运营调高到硬上限之上：合法性按调高后的告警线判", () => {
    expect(ownerStorageHardCapBytesOf({ v: 1, hardCapMb: 5_000 }, 5_000 * MB)).toBe(6_144 * MB);
    expect(ownerStorageHardCapBytesOf({ v: 1, hardCapMb: 5_001 }, 5_000 * MB)).toBe(5_001 * MB);
  });
});

describe("ownerStorageFull", () => {
  it("严格超过硬上限才算越线", () => {
    expect(ownerStorageFull(6_144 * MB, 6_144 * MB)).toBe(false);
    expect(ownerStorageFull(6_144 * MB + 1, 6_144 * MB)).toBe(true);
    expect(ownerStorageFull(0, 6_144 * MB)).toBe(false);
  });
});
