import { describe, expect, it } from "vitest";

import { type TaintSource } from "@sigla/agent-tooling";

import {
  parseSkillDerivations,
  sameSkillRevocation,
  skillLineageVersions,
  skillRevocationDescendants,
  solveSkillRevocation,
  type SkillLineageSkill,
  type SkillLineageVersion,
} from "./skillLineage";
import { skillTaintSource } from "./skillTaintSource";

const EVIL: TaintSource = { kind: "web", ref: "evil.com" };
const OTHER: TaintSource = { kind: "web", ref: "fine.org" };

let hashSeq = 0;
function v(
  skillId: string,
  version: number,
  over: Partial<SkillLineageVersion> = {},
): SkillLineageVersion {
  hashSeq += 1;
  return {
    skillId,
    version,
    parentVersion: version === 1 ? null : version - 1,
    origin: "owner_edit",
    restoredFrom: null,
    contentHash: String(hashSeq).padStart(64, "0"),
    contentPruned: false,
    taintSources: [],
    derivedFrom: [],
    ...over,
  };
}

const skillsOf = (versions: readonly SkillLineageVersion[]): SkillLineageSkill[] => {
  const current = new Map<string, number>();
  for (const item of versions) {
    current.set(item.skillId, Math.max(current.get(item.skillId) ?? 0, item.version));
  }
  return [...current].map(([skillId, currentVersion]) => ({ skillId, currentVersion }));
};

describe("solveSkillRevocation", () => {
  it("多层派生：根停用，子与孙各回到不含该谱系的最近版本", () => {
    const versions = [
      v("root", 1),
      v("root", 2),
      v("child", 1),
      v("child", 2, { origin: "bot_write", derivedFrom: [{ skillId: "root", version: 2 }] }),
      // 所有者在坏版本上手改：版本链继承
      v("child", 3),
      v("grand", 1),
      v("grand", 2, { origin: "bot_write", derivedFrom: [{ skillId: "child", version: 3 }] }),
    ];
    expect(
      solveSkillRevocation({ kind: "skill", skillId: "root" }, skillsOf(versions), versions),
    ).toEqual([
      { skillId: "root", action: "disable", fromVersion: 2, root: true },
      { skillId: "child", action: "revert", fromVersion: 3, toVersion: 1, toTrust: "trusted" },
      { skillId: "grand", action: "revert", fromVersion: 2, toVersion: 1, toTrust: "trusted" },
    ]);
  });

  it("分叉：只有当前版本在谱系里的 skill 受影响；派生自干净版本的不动", () => {
    const versions = [
      v("root", 1),
      // a 当前派生自根 → 受影响
      v("a", 1),
      v("a", 2, { derivedFrom: [{ skillId: "root", version: 1 }] }),
      // b 的坏版本已被恢复掉（恢复只看复制目标）→ 当前干净
      v("b", 1),
      v("b", 2, { derivedFrom: [{ skillId: "root", version: 1 }] }),
      v("b", 3, { origin: "restore", restoredFrom: 1 }),
      // c 派生自 b 的干净当前版本 → 不动
      v("c", 1, { derivedFrom: [{ skillId: "b", version: 3 }] }),
      // d 派生自 b 的坏版本 → 受影响、无干净版本可回 → 停用
      v("d", 1, { derivedFrom: [{ skillId: "b", version: 2 }] }),
    ];
    const steps = solveSkillRevocation(
      { kind: "skill", skillId: "root" },
      skillsOf(versions),
      versions,
    );
    expect(steps.map((step) => [step.skillId, step.action])).toEqual([
      ["root", "disable"],
      ["a", "revert"],
      ["d", "disable"],
    ]);
  });

  it("无可回退版本：v1 就在谱系里 → 停用；干净旧版本内容被裁剪也不算可回", () => {
    const versions = [
      v("root", 1),
      v("only", 1, { derivedFrom: [{ skillId: "root", version: 1 }] }),
      v("pruned", 1, { contentPruned: true }),
      v("pruned", 2, { derivedFrom: [{ skillId: "root", version: 1 }] }),
    ];
    expect(
      solveSkillRevocation({ kind: "skill", skillId: "root" }, skillsOf(versions), versions),
    ).toEqual([
      { skillId: "root", action: "disable", fromVersion: 1, root: true },
      { skillId: "only", action: "disable", fromVersion: 1, root: false },
      { skillId: "pruned", action: "disable", fromVersion: 2, root: false },
    ]);
  });

  it("从污染来源出发：沿污染来源与 skill 来源两条边，回到最近可信版本；没有根 skill 要停", () => {
    const versions = [
      v("doc", 1),
      v("doc", 2, { origin: "bot_write", taintSources: [EVIL] }),
      // 谱系传递：父版本污染并入
      v("doc", 3, { taintSources: [EVIL] }),
      // 加载了 doc@3 写出的 → `skill` 来源边
      v("next", 1, { taintSources: [OTHER] }),
      v("next", 2, {
        origin: "bot_write",
        taintSources: [OTHER, skillTaintSource("doc", 3), EVIL],
      }),
      // 只有别的来源 → 不动
      v("clean", 1, { taintSources: [OTHER] }),
    ];
    expect(
      solveSkillRevocation({ kind: "source", source: EVIL }, skillsOf(versions), versions),
    ).toEqual([
      { skillId: "doc", action: "revert", fromVersion: 3, toVersion: 1, toTrust: "trusted" },
      {
        skillId: "next",
        action: "revert",
        fromVersion: 2,
        toVersion: 1,
        toTrust: "untrusted",
      },
    ]);
  });

  it("污染来源只经 skill 来源边传递（派生自缺失时）也能找到", () => {
    const versions = [
      v("doc", 1, { taintSources: [EVIL] }),
      v("next", 1),
      v("next", 2, { taintSources: [skillTaintSource("doc", 1)] }),
    ];
    expect([...skillLineageVersions({ kind: "source", source: EVIL }, versions)].sort()).toEqual([
      "doc@1",
      "next@2",
    ]);
  });

  it("跨 skill 成环迭代到不动点", () => {
    const versions = [
      v("root", 1),
      v("a", 1, { derivedFrom: [{ skillId: "b", version: 2 }] }),
      v("b", 1),
      v("b", 2, { derivedFrom: [{ skillId: "root", version: 1 }] }),
      v("a", 2),
      v("b", 3, { derivedFrom: [{ skillId: "a", version: 2 }] }),
    ];
    expect([...skillLineageVersions({ kind: "skill", skillId: "root" }, versions)].sort()).toEqual([
      "a@1",
      "a@2",
      "b@2",
      "b@3",
      "root@1",
    ]);
  });

  it("被删的根只剩派生自里的快照：按 skillId 仍能找到后代", () => {
    const versions = [v("kid", 1), v("kid", 2, { derivedFrom: [{ skillId: "gone", version: 4 }] })];
    expect(
      solveSkillRevocation({ kind: "skill", skillId: "gone" }, skillsOf(versions), versions),
    ).toEqual([
      { skillId: "kid", action: "revert", fromVersion: 2, toVersion: 1, toTrust: "trusted" },
    ]);
  });

  it("撤销出的版本只看它复制的那一版：再撤一次同谱系不再受影响", () => {
    const base = v("kid", 1);
    const versions = [
      v("root", 1),
      base,
      v("kid", 2, { derivedFrom: [{ skillId: "root", version: 1 }] }),
      v("kid", 3, { origin: "cascade_revoke", contentHash: base.contentHash }),
    ];
    expect(
      solveSkillRevocation({ kind: "skill", skillId: "root" }, skillsOf(versions), versions),
    ).toEqual([{ skillId: "root", action: "disable", fromVersion: 1, root: true }]);
  });
});

describe("线上形状", () => {
  it("派生自读回丢坏项、保留删除快照 hash", () => {
    const hash = "a".repeat(64);
    expect(
      parseSkillDerivations([
        { skillId: "x", version: 1, trust: "trusted", origin: "owner_edit", contentHash: hash },
        { skillId: "y" },
      ]),
    ).toEqual([
      { skillId: "x", version: 1, trust: "trusted", origin: "owner_edit", contentHash: hash },
    ]);
  });

  it("撤销步比对：同一 skill 版本不同即不同", () => {
    expect(
      sameSkillRevocation(
        [{ skillId: "a", action: "disable", fromVersion: 1, root: true }],
        [{ skillId: "a", action: "disable", fromVersion: 2, root: true }],
      ),
    ).toBe(false);
  });
});

describe("skillRevocationDescendants（删除确认里列的后代）", () => {
  it("去掉根自己的停用步（根要被删），后代的回退 / 停用留着", () => {
    const steps = [
      { skillId: "root", action: "disable", fromVersion: 2, root: true },
      { skillId: "child", action: "revert", fromVersion: 3, toVersion: 1, toTrust: "trusted" },
      { skillId: "leaf", action: "disable", fromVersion: 1, root: false },
    ] as const;
    expect(skillRevocationDescendants(steps).map((step) => step.skillId)).toEqual([
      "child",
      "leaf",
    ]);
  });
});
