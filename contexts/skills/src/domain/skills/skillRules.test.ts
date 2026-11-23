import { describe, expect, it } from "vitest";

import { renderSkillMarkdown, sha256Hex, skillContentHashInput } from "./content/skillContent";
import { LEGACY_BRAND_NAME } from "./content/skillPassthrough";
import {
  SKILL_REFERENCE_MAX_CHARS,
  SKILL_REFERENCE_MAX_FILES,
  SKILL_TOTAL_MAX_CHARS,
  skillReferencePathIssue,
} from "./content/skillReferences";
import { skillRequirementsMet } from "./skillRequirements";
import {
  isValidSkillName,
  normalizeSkillText,
  SKILL_BODY_MAX_CHARS,
  skillInitiallyEnabled,
  skillWriteAutoDisables,
  validateSkillDraft,
} from "./skillRules";

const DRAFT = {
  name: "risk-check",
  title: "",
  description: "Check risk.",
  body: "Step 1.",
  references: [],
  requiredConnections: [],
};

describe("skill 字段规则（ADR-0307 §2）", () => {
  it("name：小写字母 / 数字 / 连字符，首尾非连字符、无 --、≤ 64", () => {
    for (const ok of ["a", "risk-check", "v2-brief", "a".repeat(64)]) {
      expect(isValidSkillName(ok)).toBe(true);
    }
    for (const bad of ["", "-a", "a-", "a--b", "Risk", "a_b", "a b", "a".repeat(65)]) {
      expect(isValidSkillName(bad)).toBe(false);
    }
  });

  it("文本卫生：拒 NUL 与孤立代理项，CRLF / CR → LF，NFC", () => {
    expect(normalizeSkillText("a\u0000")).toEqual({ ok: false, issue: "contains_nul" });
    expect(normalizeSkillText("a\uD800")).toEqual({ ok: false, issue: "invalid_utf8" });
    expect(normalizeSkillText("e\u0301\r\nb\rc")).toEqual({ ok: true, text: "é\nb\nc" });
  });

  it("草稿：规范化（单行字段去首尾空白、正文去尾部空白）；必填 / 上限按码点 / 一次给齐全部问题", () => {
    expect(validateSkillDraft({ ...DRAFT, name: " risk-check ", body: "Step 1.\n\n" })).toEqual({
      ok: true,
      // 透传字段没给即空（SIGLA-2487）
      draft: { ...DRAFT, passthrough: { license: null, compatibility: null, metadata: {} } },
      bodyOverSoftLimit: false,
      oversizedReferences: [],
    });
    expect(
      validateSkillDraft({
        name: "",
        title: "t".repeat(61),
        description: "",
        body: "😀".repeat(SKILL_BODY_MAX_CHARS + 1),
        references: [],
        requiredConnections: [],
      }),
    ).toEqual({
      ok: false,
      issues: [
        { field: "name", code: "required" },
        { field: "title", code: "too_long" },
        { field: "description", code: "required" },
        { field: "body", code: "too_long" },
      ],
    });
    // 16,000 个 emoji 是 16,000 字符（码点），在线内；超约 5,000 token 只提示
    const long = validateSkillDraft({ ...DRAFT, body: "x".repeat(SKILL_BODY_MAX_CHARS) });
    expect(long).toMatchObject({ ok: true, bodyOverSoftLimit: false });
    const cjk = validateSkillDraft({ ...DRAFT, body: "字".repeat(6_000) });
    expect(cjk).toMatchObject({ ok: true, bodyOverSoftLimit: true });
  });

  it("contentHash：同内容同 hash；标题算版本内容", async () => {
    const plain = await sha256Hex(renderSkillMarkdown(DRAFT));
    expect(plain).toMatch(/^[0-9a-f]{64}$/);
    expect(await sha256Hex(renderSkillMarkdown({ ...DRAFT }))).toBe(plain);
    expect(await sha256Hex(renderSkillMarkdown({ ...DRAFT, title: "Risk" }))).not.toBe(plain);
  });

  it("contentHash：没有参考资料时 = SKILL.md 渲染（2480 起的 hash 不变）；参考资料按 path 排序进 hash", async () => {
    expect(skillContentHashInput(DRAFT)).toBe(renderSkillMarkdown(DRAFT));
    const a = { path: "references/a.md", content: "A" };
    const b = { path: "references/b.csv", content: "B" };
    expect(skillContentHashInput({ ...DRAFT, references: [b, a] })).toBe(
      skillContentHashInput({ ...DRAFT, references: [a, b] }),
    );
    expect(await sha256Hex(skillContentHashInput({ ...DRAFT, references: [a] }))).not.toBe(
      await sha256Hex(skillContentHashInput(DRAFT)),
    );
  });
});

describe("需要的连接（ADR-0307 §2 / §6.1）", () => {
  it("规范化：按 connector 排序、去空白；形状不对 / 重复 / 超量一次给齐", () => {
    const result = validateSkillDraft({
      ...DRAFT,
      requiredConnections: [
        { connector: " notion ", level: "read" },
        { connector: "gmail", level: "write" },
      ],
    });
    expect(result).toMatchObject({
      ok: true,
      draft: {
        requiredConnections: [
          { connector: "gmail", level: "write" },
          { connector: "notion", level: "read" },
        ],
      },
    });
    const bad = validateSkillDraft({
      ...DRAFT,
      requiredConnections: [
        { connector: "mcp_my-server", level: "read" },
        { connector: "gmail", level: "read" },
        { connector: "gmail", level: "write" },
        ...Array.from({ length: 7 }, (_, i) => ({
          connector: `c${String(i)}`,
          level: "read" as const,
        })),
      ],
    });
    expect(bad).toMatchObject({
      ok: false,
      issues: [
        { field: "requiredConnections", code: "too_many" },
        { field: "requiredConnections", code: "invalid_connector", connector: "mcp_my-server" },
        { field: "requiredConnections", code: "duplicate_connector", connector: "gmail" },
      ],
    });
  });

  it("算版本内容：进 hash 与 metadata.sigla-requires；空的时候渲染与 2482 之前逐字相同", async () => {
    expect(renderSkillMarkdown(DRAFT)).not.toContain("sigla-requires");
    const gated = {
      ...DRAFT,
      requiredConnections: [{ connector: "gmail", level: "write" as const }],
    };
    expect(renderSkillMarkdown(gated)).toContain(
      // 规范要求 metadata 值是字符串、skills-ref 用 strictyaml（不认流式写法）：写成 JSON 文本的字符串值（SIGLA-2487）
      'metadata:\n  sigla-requires: "[{\\"connector\\":\\"gmail\\",\\"level\\":\\"write\\"}]"\n---',
    );
    expect(await sha256Hex(skillContentHashInput(gated))).not.toBe(
      await sha256Hex(skillContentHashInput(DRAFT)),
    );
    expect(renderSkillMarkdown({ ...gated, title: "Mail" })).toContain(
      'metadata:\n  sigla-title: "Mail"\n  sigla-requires: ',
    );
  });

  it("门控：write 授予满足 read 声明，read 授予不满足 write 声明；没授予 = 不满足", () => {
    const gmail = (level: "read" | "write") => [{ connector: "gmail", level }];
    expect(skillRequirementsMet(gmail("read"), { gmail: { level: "write" } })).toBe(true);
    expect(skillRequirementsMet(gmail("read"), { gmail: { level: "read" } })).toBe(true);
    expect(skillRequirementsMet(gmail("write"), { gmail: { level: "read" } })).toBe(false);
    expect(skillRequirementsMet(gmail("read"), {})).toBe(false);
    expect(skillRequirementsMet([], {})).toBe(true);
  });
});

describe("参考资料（ADR-0307 §2）", () => {
  const ref = (path: string, content = "x") => ({ path, content });

  it("路径：references/ 下一层、文件名字符集、扩展名白名单（不分大小写）", () => {
    for (const ok of [
      "references/a.md",
      "references/Notes_v2.TXT",
      "references/d.csv",
      "references/x.json",
    ]) {
      expect(skillReferencePathIssue(ok)).toBeNull();
    }
    for (const bad of [
      "a.md",
      "references/",
      "references/sub/a.md",
      "references/.hidden.md",
      "references/../a.md",
      "references/a b.md",
      `references/${"a".repeat(98)}.md`,
    ]) {
      expect(skillReferencePathIssue(bad)).toBe("invalid_path");
    }
    for (const bad of ["references/a.py", "references/a.zip", "references/a"]) {
      expect(skillReferencePathIssue(bad)).toBe("unsupported_extension");
    }
  });

  it("合规的参考资料规范化（去尾部空白、CRLF → LF）并按 path 排序", () => {
    const result = validateSkillDraft({
      ...DRAFT,
      references: [ref("references/b.md", "B\r\n\n"), ref(" references/a.json ", "{}")],
    });
    expect(result).toMatchObject({
      ok: true,
      draft: { references: [ref("references/a.json", "{}"), ref("references/b.md", "B")] },
      oversizedReferences: [],
    });
  });

  it("单文件问题带 path：路径 / 扩展名 / 不分大小写重名 / 空 / 超 50,000 / 文本卫生", () => {
    const result = validateSkillDraft({
      ...DRAFT,
      references: [
        ref("references/sub/a.md"),
        ref("references/a.py"),
        ref("references/dup.md"),
        ref("references/DUP.md"),
        ref("references/empty.md", "  \n"),
        ref("references/big.txt", "😀".repeat(SKILL_REFERENCE_MAX_CHARS + 1)),
        ref("references/nul.md", "a\u0000"),
      ],
    });
    expect(result).toEqual({
      ok: false,
      issues: [
        { field: "references", code: "invalid_path", path: "references/sub/a.md" },
        { field: "references", code: "unsupported_extension", path: "references/a.py" },
        { field: "references", code: "duplicate_path", path: "references/DUP.md" },
        { field: "references", code: "required", path: "references/empty.md" },
        { field: "references", code: "too_long", path: "references/big.txt" },
        { field: "references", code: "contains_nul", path: "references/nul.md" },
      ],
    });
  });

  it("恰好上限放行；超过 8 个、整份（正文 + 参考）超 200,000 字符是整组问题", () => {
    const exact = Array.from({ length: SKILL_REFERENCE_MAX_FILES }, (_, index) =>
      ref(`references/r${String(index)}.md`, "a".repeat(SKILL_REFERENCE_MAX_CHARS)),
    );
    // 8 × 50,000 = 400,000 > 200,000：数量放行、整份超限
    expect(validateSkillDraft({ ...DRAFT, references: exact })).toEqual({
      ok: false,
      issues: [{ field: "references", code: "skill_too_large" }],
    });
    const fits = [
      ref("references/a.md", "a".repeat(SKILL_REFERENCE_MAX_CHARS)),
      ref("references/b.md", "a".repeat(SKILL_REFERENCE_MAX_CHARS)),
      ref("references/c.md", "a".repeat(SKILL_REFERENCE_MAX_CHARS)),
      ref("references/d.md", "a".repeat(SKILL_TOTAL_MAX_CHARS - 3 * SKILL_REFERENCE_MAX_CHARS - 7)),
    ];
    // 正文 "Step 1." 7 字符 + 参考恰好凑满 200,000
    expect(validateSkillDraft({ ...DRAFT, references: fits }).ok).toBe(true);
    const nine = [...exact.slice(0, 8).map((item) => ref(item.path)), ref("references/r8.md")];
    expect(validateSkillDraft({ ...DRAFT, references: nine })).toEqual({
      ok: false,
      issues: [{ field: "references", code: "too_many" }],
    });
  });

  it("超 read_skill 单次上限（约 8K token）的参考文件放行但列为 oversized（编辑器提示拆分）", () => {
    const result = validateSkillDraft({
      ...DRAFT,
      references: [ref("references/big.md", "a".repeat(40_000)), ref("references/small.md")],
    });
    expect(result).toMatchObject({ ok: true, oversizedReferences: ["references/big.md"] });
  });
});

describe("规范透传字段（ADR-0307 §2，SIGLA-2487）", () => {
  it("规范化：空串当没有、去首尾空白、metadata 键按字典序；compatibility ≤ 500、平台前缀键与空键拒", () => {
    expect(
      validateSkillDraft({
        ...DRAFT,
        passthrough: { license: " MIT ", compatibility: "", metadata: { z: "1", a: " 2 " } },
      }),
    ).toMatchObject({
      ok: true,
      draft: { passthrough: { license: "MIT", compatibility: null, metadata: { a: "2", z: "1" } } },
    });
    const bad = validateSkillDraft({
      ...DRAFT,
      passthrough: {
        license: null,
        compatibility: "x".repeat(501),
        metadata: { "sigla-trust": "trusted", " ": "v", [`${LEGACY_BRAND_NAME}-x`]: "y" },
      },
    });
    expect(bad).toMatchObject({
      ok: false,
      issues: [
        { field: "passthrough", code: "too_long", key: "compatibility" },
        { field: "passthrough", code: "invalid_metadata_key", key: "metadata.sigla-trust" },
        { field: "passthrough", code: "invalid_metadata_key", key: "metadata." },
        {
          field: "passthrough",
          code: "invalid_metadata_key",
          key: `metadata.${LEGACY_BRAND_NAME}-x`,
        },
      ],
    });
  });

  it("进 hash：透传字段变了即新内容；空透传与没给渲染逐字相同", async () => {
    const withLicense = {
      ...DRAFT,
      passthrough: { license: "MIT", compatibility: null, metadata: {} },
    };
    expect(
      renderSkillMarkdown({
        ...DRAFT,
        passthrough: { license: null, compatibility: null, metadata: {} },
      }),
    ).toBe(renderSkillMarkdown(DRAFT));
    expect(renderSkillMarkdown(withLicense)).toContain('description: "');
    expect(renderSkillMarkdown(withLicense)).toContain('\nlicense: "MIT"\n---');
    expect(await sha256Hex(skillContentHashInput(withLicense))).not.toBe(
      await sha256Hex(skillContentHashInput(DRAFT)),
    );
  });
});

describe("写入时的启停规则（ADR-0307 §2 / §5.3 / §7.6 / §8）", () => {
  it("新建：编辑器 / 复制 / bot 写出可信版本即启用；导入一律停用；不可信版本停用，除非确认卡上补了目录描述", () => {
    expect(
      skillInitiallyEnabled({
        origin: "owner_edit",
        trust: "trusted",
        catalogDescriptionGiven: false,
      }),
    ).toBe(true);
    expect(
      skillInitiallyEnabled({
        origin: "copy_official",
        trust: "trusted",
        catalogDescriptionGiven: false,
      }),
    ).toBe(true);
    expect(
      skillInitiallyEnabled({
        origin: "import",
        trust: "untrusted",
        catalogDescriptionGiven: false,
      }),
    ).toBe(false);
    expect(
      skillInitiallyEnabled({ origin: "import", trust: "trusted", catalogDescriptionGiven: true }),
    ).toBe(false);
    expect(
      skillInitiallyEnabled({
        origin: "bot_write",
        trust: "untrusted",
        catalogDescriptionGiven: false,
      }),
    ).toBe(false);
    expect(
      skillInitiallyEnabled({
        origin: "bot_write",
        trust: "untrusted",
        catalogDescriptionGiven: true,
      }),
    ).toBe(true);
  });

  it("不变量 1：启用着的 skill 新当前版本不可信且没有所有者亲写的目录描述 ⇒ 自动停用；其余不动", () => {
    const base = { wasEnabled: true, trust: "untrusted", ownerCatalogDescription: false } as const;
    expect(skillWriteAutoDisables(base)).toBe(true);
    expect(skillWriteAutoDisables({ ...base, wasEnabled: false })).toBe(false);
    expect(skillWriteAutoDisables({ ...base, trust: "trusted" })).toBe(false);
    expect(skillWriteAutoDisables({ ...base, ownerCatalogDescription: true })).toBe(false);
  });
});
