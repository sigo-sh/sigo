// Skill 上传导入与导出（SIGLA-2487，ADR-0307 §2）：真实 schema + 真实 repository，只把 DO 的 SqlStorage 换成 node:sqlite 替身。
// 验：上传（zip / .skill / .md）落库与污染来源（原文件名 + 包 SHA-256）、压缩包拒收走 invalid_import、透传字段存储与编辑器沿用、
// 导出往返（内容逐字相同、库状态不随文件走、导入后为不可信停用）。
import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import type { SkillCreateRequest, SkillDetail } from "../../domain/skills/skillProtocol";
import { setup } from "../../infrastructure/sqlite/__fixtures__/skillsDbHarness";
import { SkillRepository } from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import { SkillService } from "./SkillService";

const AT = new Date("2026-11-16T00:00:00Z");

const DRAFT: SkillCreateRequest = {
  name: "risk-scan",
  title: "Risk check",
  description: "Check position risk before any trade.",
  body: "Read references/limits.md, then compare.",
  references: [{ path: "references/limits.md", content: "Max leverage 5x." }],
  requiredConnections: [{ connector: "gmail", level: "read" }],
};

function harness() {
  const { storage, now, host } = setup();
  let seq = 0;
  const repo = new SkillRepository(
    {
      storage,
      now,
      newId: () => `skill-${String((seq += 1)).padStart(3, "0")}`,
    },
    { host },
  );
  const service = new SkillService({
    skills: () => repo,
    grants: () => ({}),
    isOfficialConnector: () => true,
    stateEvents: () => [],
    nonce: () => "NONCE",
  });
  return { service };
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

async function sha256(bytes: Uint8Array): Promise<string> {
  return [
    ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)),
  ]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function ok(result: Awaited<ReturnType<SkillService["importSkill"]>>): SkillDetail {
  if (!result.ok) throw new Error(`write failed: ${result.error}`);
  return result.skill;
}

/** 版本内容字段（逐字比对用）。 */
function content(skill: SkillDetail) {
  const { name, title, description, body, references, requiredConnections, passthrough } = skill;
  return { name, title, description, body, references, requiredConnections, passthrough };
}

describe("上传导入（§2）", () => {
  it("zip：落库停用、不可信、污染来源 = 原文件名 + 包 SHA-256；参考资料与透传字段入库，白名单外不入库", async () => {
    const { service } = harness();
    const bytes = zipSync({
      "risk-scan/SKILL.md": strToU8(
        [
          "---",
          "name: risk-scan",
          "description: Check risk.",
          "license: MIT",
          "metadata:",
          "  author: someone",
          "---",
          "",
          "Read references/limits.md.",
        ].join("\n"),
      ),
      "risk-scan/references/limits.md": strToU8("Max 5x."),
      "risk-scan/scripts/run.py": strToU8("print(1)"),
    });
    const skill = ok(
      await service.importSkill({
        file: { name: "folder/../risk-scan.skill", base64: base64(bytes) },
      }),
    );
    expect(skill).toMatchObject({
      name: "risk-scan",
      enabled: false,
      origin: "import",
      trust: "untrusted",
      references: [{ path: "references/limits.md", content: "Max 5x." }],
      passthrough: { license: "MIT", compatibility: null, metadata: { author: "someone" } },
      taintSources: [{ kind: "skill_import", ref: `risk-scan.skill ${await sha256(bytes)}` }],
    });
  });

  it("压缩包拒收与坏 base64 → invalid_import（带原因）", async () => {
    const { service } = harness();
    const traversal = zipSync({ "SKILL.md": strToU8("x") });
    // 把文件名就地改成 `../SKILL` + `.md` 同长：本地头与中央目录两处
    const evil = traversal.slice();
    const name = strToU8("SKILL.md");
    const replaced = strToU8("../KL.md");
    for (let i = 0; i + name.length <= evil.length; i += 1) {
      if (name.every((byte, k) => evil[i + k] === byte)) evil.set(replaced, i);
    }
    expect(await service.importSkill({ file: { name: "x.zip", base64: base64(evil) } })).toEqual({
      ok: false,
      error: "invalid_import",
      issue: "unsafe_path",
    });
    expect(await service.importSkill({ file: { name: "x.zip", base64: "@@@" } })).toEqual({
      ok: false,
      error: "invalid_import",
      issue: "corrupt",
    });
  });

  it("编辑器保存不带透传字段时沿用当前版本的（不丢导入来的 license / metadata）", async () => {
    const { service } = harness();
    const created = ok(
      await service.create({
        ...DRAFT,
        passthrough: { license: "MIT", compatibility: null, metadata: { author: "a" } },
      }),
    );
    const edited = ok(
      await service.update(created.skillId, {
        ...DRAFT,
        body: "Changed.",
        baseVersion: created.currentVersion,
      }),
    );
    expect(edited.currentVersion).toBe(2);
    expect(edited.passthrough).toEqual({
      license: "MIT",
      compatibility: null,
      metadata: { author: "a" },
    });
  });
});

describe("导出往返（§2）", () => {
  it("单个导出再导入：内容字段逐字相同；库状态不随文件走；导入后为不可信、停用", async () => {
    const source = harness();
    const original = ok(
      await source.service.create({
        ...DRAFT,
        passthrough: {
          license: "Apache-2.0",
          compatibility: "Needs network",
          metadata: { author: "a" },
        },
      }),
    );
    // 库状态：可信、启用、仅所有者点名、目录描述——都不该出现在文件里
    await source.service.setState(original.skillId, {
      invocation: "owner_only",
      catalogDescription: "Owner-written catalog line.",
    });
    const file = source.service.exportOne(original.skillId, AT)!;
    expect(file.fileName).toBe("risk-scan.zip");
    const md = new TextDecoder().decode(unzipSync(file.bytes)["risk-scan/SKILL.md"]);
    for (const leaked of ["owner_only", "Owner-written", "enabled", "trust", "version", "origin"]) {
      expect(md).not.toContain(leaked);
    }

    const target = harness();
    const back = ok(
      await target.service.importSkill({
        file: { name: file.fileName, base64: base64(file.bytes) },
      }),
    );
    expect(content(back)).toEqual(content(original));
    expect(back).toMatchObject({
      enabled: false,
      trust: "untrusted",
      origin: "import",
      invocation: "model_and_owner",
      catalogDescription: null,
      currentVersion: 1,
    });
  });

  it("全部导出：只出所有者 skill 的当前版本；不可信 skill 照常导出；无参考资料的单个导出是 SKILL.md", async () => {
    const { service } = harness();
    const a = ok(await service.create(DRAFT));
    ok(await service.update(a.skillId, { ...DRAFT, body: "v2 body.", baseVersion: 1 }));
    ok(
      await service.importSkill({
        text: "---\nname: pasted\ndescription: From paste.\n---\n\nPasted body.\n",
      }),
    );
    const all = unzipSync(service.exportAll(AT).bytes);
    expect(Object.keys(all).sort()).toEqual([
      "pasted/SKILL.md",
      "risk-scan/SKILL.md",
      "risk-scan/references/limits.md",
    ]);
    expect(new TextDecoder().decode(all["risk-scan/SKILL.md"])).toContain("v2 body.");
    const pasted = service.snapshot().skills.find((skill) => skill.name === "pasted")!;
    expect(service.exportOne(pasted.skillId, AT)?.fileName).toBe("SKILL.md");
    expect(service.exportOne("missing", AT)).toBeNull();
  });
});
