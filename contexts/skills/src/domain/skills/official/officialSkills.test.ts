import { describe, expect, it } from "vitest";

import { sha256Hex, skillContentHashInput } from "../content/skillContent";
import { scanSkillDraft } from "../content/skillScan";
import { validateSkillDraft, type SkillDraft } from "../skillRules";
import {
  isOfficialSkillName,
  OFFICIAL_SKILLS,
  officialCopyName,
  officialKeyOfSkillId,
  officialPlatformVersion,
  officialPreinstalledKeys,
  officialSkillEntryId,
  officialSkillLatest,
  officialSkillVersion,
  type OfficialSkill,
} from "./officialSkills";

// 官方 skill 目录（ADR-0307 §10，SIGLA-2494）：已发布版本不可变（快照）、过同一套字段规则与扫描、首发四份的 key / 预置口径。

function draftOf(key: string, version: number): SkillDraft {
  const content = officialSkillVersion(key, version)!;
  return {
    name: content.key,
    title: "",
    description: content.description,
    body: content.body,
    references: [...content.references],
    requiredConnections: [],
  };
}

/**
 * 🔒 已发布版本的内容 hash（规范化渲染的 SHA-256，同所有者版本的 `contentHash` 口径）。改了已发布版本的任何字节这里就红：方法改进只能在该 key 的
 * `versions` 末尾追加新版本，并在这里追加一行，不许改已有行。
 */
const PUBLISHED_HASHES: Readonly<Record<string, string>> = {
  "morning-brief@1": "b5c9abd1a36e96bf06d4c761c65ec68cf6b08c4b74fbc59438576e813d2f0a28",
  "risk-check@1": "2eddeb864214776a322dad53d5243156ae27a2a916ca8db948ab995a951cffc7",
  "trade-review@1": "95e0a5dc7e1475422a1852a91617afe9d9d53df56f10ce7a4e18eb87bf25c7b3",
  "trade-journal@1": "81daa9e57141e9e062faa3a6f1c2ba70e80fdf0c0dbd1cf8046b51755107bd6a",
};

describe("官方 skill 目录（ADR-0307 §10）", () => {
  it("首发四份：key、预置两份（risk-check / trade-journal）、都在架", () => {
    expect(OFFICIAL_SKILLS.map((skill) => skill.key)).toEqual([
      "morning-brief",
      "risk-check",
      "trade-review",
      "trade-journal",
    ]);
    expect(officialPreinstalledKeys()).toEqual(["risk-check", "trade-journal"]);
    for (const skill of OFFICIAL_SKILLS) expect(officialPlatformVersion(skill.key)).toBe(1);
  });

  it("已发布版本不可变：每版内容 hash 与快照逐一相同；版本号从 1 连续、key 与所属官方 skill 一致", async () => {
    const actual: Record<string, string> = {};
    for (const skill of OFFICIAL_SKILLS) {
      skill.versions.forEach((version, index) => {
        expect(version.version).toBe(index + 1);
        expect(version.key).toBe(skill.key);
      });
      for (const version of skill.versions) {
        actual[`${skill.key}@${String(version.version)}`] = await sha256Hex(
          skillContentHashInput(draftOf(skill.key, version.version)),
        );
      }
    }
    expect(actual).toEqual(PUBLISHED_HASHES);
  });

  it("每个已发布版本过字段规则、过扫描（可信档无拒收、不带 URL / 地址等提示项）", () => {
    for (const skill of OFFICIAL_SKILLS) {
      for (const version of skill.versions) {
        const draft = draftOf(skill.key, version.version);
        // 已是规范化形态（规范化不改一个字）：读到的正文与复制出的版本逐字相同
        expect(validateSkillDraft(draft)).toMatchObject({
          ok: true,
          draft: { description: draft.description, body: draft.body },
        });
        // 官方 skill 恒可信，但按不可信档扫也不该拒：正文不含编码块 / 索要密钥 / 写死转账
        expect(scanSkillDraft(draft, { trusted: false }).verdict).not.toBe("rejected");
        expect(scanSkillDraft(draft, { trusted: true })).toMatchObject({ verdict: "clean" });
      }
    }
  });

  it("只收只读方法：正文不让模型下单 / 改单 / 转账（明示不做）", () => {
    for (const skill of OFFICIAL_SKILLS) {
      const body = officialSkillLatest(skill.key)!.body;
      expect(body).not.toMatch(/\b(place|submit) (an? )?(market |limit )?orders?\b/i);
      expect(body).not.toMatch(/\btransfer\b|\bwithdraw\b/i);
    }
  });

  it("官方条目 id 由 key 派生、可逆；不是官方条目的 id → null", () => {
    expect(officialSkillEntryId("risk-check")).toBe("official-risk-check");
    expect(officialKeyOfSkillId("official-risk-check")).toBe("risk-check");
    expect(officialKeyOfSkillId("official-nope")).toBeNull();
    expect(officialKeyOfSkillId("019a0000-risk-check")).toBeNull();
  });

  it("name 命名空间：官方 key 不分大小写占用，含已下线的", () => {
    const retired: OfficialSkill = { ...OFFICIAL_SKILLS[0]!, key: "old-brief", retired: true };
    const catalog = [...OFFICIAL_SKILLS, retired];
    expect(isOfficialSkillName("Risk-Check")).toBe(true);
    expect(isOfficialSkillName("risk-checks")).toBe(false);
    expect(isOfficialSkillName("old-brief", catalog)).toBe(true);
    // 下线：不再解析平台版本（引用不可解析），已发布版本仍可读（复制为我的、历史记录）
    expect(officialPlatformVersion("old-brief", catalog)).toBeNull();
    expect(officialSkillVersion("old-brief", 1, catalog)).not.toBeNull();
    expect(officialSkillLatest("old-brief", catalog)).not.toBeNull();
    expect(officialPreinstalledKeys(catalog)).not.toContain("old-brief");
  });

  it("复制为我的默认 name：my-<key>，占用递增 -2、-3", () => {
    const taken = new Set<string>();
    expect(officialCopyName("risk-check", (name) => taken.has(name))).toBe("my-risk-check");
    taken.add("my-risk-check");
    expect(officialCopyName("risk-check", (name) => taken.has(name))).toBe("my-risk-check-2");
    taken.add("my-risk-check-2");
    expect(officialCopyName("risk-check", (name) => taken.has(name))).toBe("my-risk-check-3");
  });
});
