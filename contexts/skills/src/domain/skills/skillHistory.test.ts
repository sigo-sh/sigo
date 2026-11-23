import { describe, expect, it } from "vitest";

import {
  SKILL_RETAINED_VERSIONS,
  skillProtectedVersions,
  skillRestoreSkips,
  skillUndoTarget,
  skillVersionsToPrune,
  type SkillRetentionVersion,
} from "./skillHistory";

const versions = (count: number, untrusted: readonly number[] = []): SkillRetentionVersion[] =>
  Array.from({ length: count }, (_, i) => ({
    version: i + 1,
    trusted: !untrusted.includes(i + 1),
    pruned: false,
  }));

describe("skillProtectedVersions", () => {
  it("当前版本 + 最近一个可信版本", () => {
    const all = versions(5, [4, 5]);
    expect([...skillProtectedVersions(all, 5)].sort()).toEqual([3, 5]);
  });
});

describe("skillVersionsToPrune", () => {
  it("20 版以内不裁", () => {
    expect(skillVersionsToPrune(versions(SKILL_RETAINED_VERSIONS), 20)).toEqual([]);
  });

  it("第 21 版写入后裁最旧的非保护版本", () => {
    expect(skillVersionsToPrune(versions(21), 21)).toEqual([1]);
  });

  it("保护集永不被裁：最近一个可信版本落在 20 版之外也留", () => {
    const all = versions(
      22,
      Array.from({ length: 21 }, (_, i) => i + 2),
    );
    // v1 是唯一可信版本 → 保护；v2 在 20 版之外 → 裁
    expect(skillVersionsToPrune(all, 22)).toEqual([2]);
  });

  it("已裁的不重复列", () => {
    const all = versions(23).map((item) => (item.version === 1 ? { ...item, pruned: true } : item));
    expect(skillVersionsToPrune(all, 23)).toEqual([2, 3]);
  });
});

describe("skillUndoTarget", () => {
  const history = [
    { version: 3, parentVersion: 2, contentPruned: false },
    { version: 2, parentVersion: 1, contentPruned: false },
    { version: 1, parentVersion: null, contentPruned: false },
  ];

  it("当前版本的父版本仍有内容 → 父版本", () => {
    expect(skillUndoTarget(history, 3)).toBe(2);
  });

  it("只有 v1 / 父版本内容已清理 → null", () => {
    expect(skillUndoTarget(history.slice(2), 1)).toBeNull();
    expect(
      skillUndoTarget(
        history.map((item) => (item.version === 2 ? { ...item, contentPruned: true } : item)),
        3,
      ),
    ).toBeNull();
  });
});

describe("skillRestoreSkips", () => {
  it("恢复到 v2（当前 v5）跳过 v3、v4，新的在前", () => {
    expect(skillRestoreSkips([5, 4, 3, 2, 1], 2, 5)).toEqual([4, 3]);
  });

  it("恢复到父版本不跳过任何版本", () => {
    expect(skillRestoreSkips([5, 4, 3], 4, 5)).toEqual([]);
  });
});
