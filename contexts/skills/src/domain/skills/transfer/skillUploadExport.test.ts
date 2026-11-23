import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import { renderSkillMarkdown } from "../content/skillContent";
import { validateSkillDraft, type SkillDraft } from "../skillRules";
import { exportSkill, exportSkillLibrary, SKILL_LIBRARY_EXPORT_FILE_NAME } from "./skillExport";
import { parseSkillUpload } from "./skillUpload";

const AT = new Date("2026-11-16T00:00:00Z");

const FULL: SkillDraft = {
  name: "risk-check",
  title: "Risk check",
  description: "Check position risk before any trade: use when the user asks to trade.",
  body: "# Steps\n\n1. Read `references/limits.md`.\n2. Compare.",
  references: [
    { path: "references/limits.md", content: "Max leverage 5x." },
    { path: "references/table.csv", content: "coin,limit\nBTC,5" },
  ],
  requiredConnections: [{ connector: "gmail", level: "read" }],
  passthrough: {
    license: "MIT",
    compatibility: "Needs network access",
    metadata: { author: "someone", version: "1.2" },
  },
};

const PLAIN: SkillDraft = {
  name: "brief",
  title: "",
  description: "Write the brief.",
  body: "Do it.",
  references: [],
  requiredConnections: [],
};

function valid(draft: SkillDraft) {
  const result = validateSkillDraft(draft);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.draft;
}

describe("parseSkillUpload（ADR-0307 §2 上传）", () => {
  it(".md 直接当 SKILL.md；不认识的扩展名拒", () => {
    const result = parseSkillUpload("SKILL.md", strToU8(renderSkillMarkdown(PLAIN)));
    expect(result).toMatchObject({ ok: true, parsed: { dropped: [], draft: { name: "brief" } } });
    expect(parseSkillUpload("skill.txt", strToU8("x"))).toEqual({
      ok: false,
      issue: "unsupported_file",
    });
  });

  it("根是 skill 文件夹或 SKILL.md 在根都认；白名单外进「已丢弃」，正文提到的单独列；macOS 元数据不列", () => {
    const files = {
      "SKILL.md": strToU8(
        "---\nname: a\ndescription: b\n---\n\nRun `scripts/run.py`, then read references/notes.md.\n",
      ),
      "references/notes.md": strToU8("notes"),
      "references/deep/x.md": strToU8("nested"),
      "references/data.bin": strToU8("bin"),
      "scripts/run.py": strToU8("print(1)"),
      "LICENSE.txt": strToU8("MIT"),
      ".DS_Store": strToU8("junk"),
    };
    const atRoot = parseSkillUpload("a.zip", zipSync(files));
    const inFolder = parseSkillUpload(
      "a.skill",
      zipSync({
        ...Object.fromEntries(Object.entries(files).map(([path, data]) => [`a/${path}`, data])),
        "__MACOSX/a/._SKILL.md": strToU8("junk"),
      }),
    );
    for (const result of [atRoot, inFolder]) {
      expect(result).toMatchObject({
        ok: true,
        parsed: {
          draft: { name: "a", references: [{ path: "references/notes.md", content: "notes" }] },
          dropped: ["LICENSE.txt", "references/data.bin", "references/deep/x.md", "scripts/run.py"],
          droppedReferenced: ["scripts/run.py"],
        },
      });
    }
  });

  it("找不到 SKILL.md、多个候选文件夹、压缩包安全拒收、参考资料非 UTF-8 一律整包拒", () => {
    expect(parseSkillUpload("a.zip", zipSync({ "README.md": strToU8("x") }))).toEqual({
      ok: false,
      issue: "missing_skill_md",
    });
    expect(
      parseSkillUpload(
        "a.zip",
        zipSync({ "a/SKILL.md": strToU8("x"), "b/SKILL.md": strToU8("y") }),
      ),
    ).toEqual({ ok: false, issue: "missing_skill_md" });
    expect(parseSkillUpload("a.zip", strToU8("not a zip"))).toEqual({
      ok: false,
      issue: "not_a_zip",
    });
    expect(
      parseSkillUpload(
        "a.zip",
        zipSync({
          "SKILL.md": strToU8(renderSkillMarkdown(PLAIN)),
          "references/x.md": new Uint8Array([0xff, 0xfe]),
        }),
      ),
    ).toEqual({ ok: false, issue: "invalid_utf8" });
  });
});

describe("导出（ADR-0307 §2）", () => {
  it("单个：有参考资料出 <name>.zip（目录 = name），否则 SKILL.md", () => {
    const zipped = exportSkill(valid(FULL), AT);
    expect(zipped.fileName).toBe("risk-check.zip");
    expect(zipped.contentType).toBe("application/zip");
    expect(Object.keys(unzipSync(zipped.bytes)).sort()).toEqual([
      "risk-check/SKILL.md",
      "risk-check/references/limits.md",
      "risk-check/references/table.csv",
    ]);
    const single = exportSkill(valid(PLAIN), AT);
    expect(single.fileName).toBe("SKILL.md");
    expect(new TextDecoder().decode(single.bytes)).toBe(renderSkillMarkdown(valid(PLAIN)));
  });

  it("往返：导出再上传导入，版本内容逐字相同（含参考资料、需要的连接、透传字段）", () => {
    for (const draft of [valid(FULL), valid(PLAIN)]) {
      const file = exportSkill(draft, AT);
      const back = parseSkillUpload(file.fileName, file.bytes);
      if (!back.ok) throw new Error(back.issue);
      expect(back.parsed.ignored).toEqual([]);
      expect(back.parsed.dropped).toEqual([]);
      expect(valid(back.parsed.draft)).toEqual(draft);
    }
  });

  it("全部导出：一个 zip、每 skill 一个文件夹", () => {
    const file = exportSkillLibrary([valid(FULL), valid(PLAIN)], AT);
    expect(file.fileName).toBe(SKILL_LIBRARY_EXPORT_FILE_NAME);
    expect(Object.keys(unzipSync(file.bytes)).sort()).toEqual([
      "brief/SKILL.md",
      "risk-check/SKILL.md",
      "risk-check/references/limits.md",
      "risk-check/references/table.csv",
    ]);
  });

  // `skills-ref validate`（agentskills.io 参考实现，Python）：设了 SKILLS_REF_BIN 才跑（CI 不装 Python 依赖），本地取证用
  // `SKILLS_REF_BIN=<venv>/bin/agentskills（PyPI `skills-ref` 装出的 CLI） pnpm --filter @sigla/bot exec vitest run src/domain/skills/skillUploadExport.test.ts`。
  const skillsRef = process.env["SKILLS_REF_BIN"];
  it.skipIf(skillsRef === undefined)("导出物通过 skills-ref validate", () => {
    const file = exportSkillLibrary(
      [
        valid(FULL),
        valid(PLAIN),
        valid({
          ...PLAIN,
          name: "tricky",
          title: 'Quotes "and" colons: here',
          description: "Multi\nline: description with # hash and 'quotes'",
          passthrough: { license: null, compatibility: null, metadata: { "odd: key": 'a"b' } },
        }),
      ],
      AT,
    );
    const root = mkdtempSync(join(tmpdir(), "skills-ref-"));
    for (const [path, bytes] of Object.entries(unzipSync(file.bytes))) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), bytes);
    }
    for (const name of ["risk-check", "brief", "tricky"]) {
      const out = execFileSync(skillsRef!, ["validate", join(root, name)], { encoding: "utf8" });
      expect(out).toContain("Valid skill");
    }
  });
});
