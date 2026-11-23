import { describe, expect, it } from "vitest";

import {
  SKILL_CATALOG_HEADING,
  SKILL_CATALOG_MAX_CHARS,
  skillCatalogOmittedLine,
  skillCatalogSection,
  type SkillCatalogEntry,
} from "./skillCatalog";

function chars(lines: readonly string[]): number {
  return [...lines.join("\n")].length;
}

/** `count` 条 skill：name `s000`…，描述 `descChars` 个码点。 */
function entries(count: number, descChars: number): SkillCatalogEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    name: `s${String(index).padStart(3, "0")}`,
    description: "d".repeat(descChars),
  }));
}

describe("skill 目录整段（ADR-0307 §4.1）", () => {
  it("空目录 → 整段不出现", () => {
    expect(skillCatalogSection([])).toEqual([]);
  });

  it("不超额：标题 + name 码点字典序、描述压平并截到 200 字符", () => {
    expect(
      skillCatalogSection([
        { name: "b", description: "Second\nline" },
        { name: "a", description: "x".repeat(250) },
      ]),
    ).toEqual([SKILL_CATALOG_HEADING, `- a: ${"x".repeat(199)}…`, "- b: Second line"]);
  });

  it("单条超长描述只截到 200，不触发折叠", () => {
    const section = skillCatalogSection([{ name: "long", description: "字".repeat(20_000) }]);
    expect(section).toEqual([SKILL_CATALOG_HEADING, `- long: ${"字".repeat(199)}…`]);
  });

  it("恰好 6,000 字符不折叠；多 1 字符即进第①步", () => {
    const name = (index: number) =>
      String.fromCharCode(97 + Math.floor(index / 26)) + String.fromCharCode(97 + (index % 26));
    // 每行 `- xx: <desc>` = 6 + desc，行前一个换行；描述 ≤ 200 不截断。凑到剩余放得进最后一行为止。
    let remaining = SKILL_CATALOG_MAX_CHARS - [...SKILL_CATALOG_HEADING].length;
    const exact: SkillCatalogEntry[] = [];
    while (remaining - 7 > 200) {
      exact.push({ name: name(exact.length), description: "d".repeat(150) });
      remaining -= 157;
    }
    const lastDesc = remaining - 7;
    exact.push({ name: "zz", description: "e".repeat(lastDesc) });
    const section = skillCatalogSection(exact);
    expect(chars(section)).toBe(SKILL_CATALOG_MAX_CHARS);
    expect(section.every((line) => !line.endsWith("…"))).toBe(true);

    const over = skillCatalogSection([
      ...exact.slice(0, -1),
      { name: "zz", description: "e".repeat(lastDesc + 1) },
    ]);
    expect(chars(over)).toBeLessThanOrEqual(SKILL_CATALOG_MAX_CHARS);
    expect(over[1]).toBe(`- aa: ${"d".repeat(79)}…`);
  });

  it("第①步：全部截到 80 字符即达标", () => {
    const section = skillCatalogSection(entries(40, 200));
    expect(section).toHaveLength(41);
    expect(section[1]).toBe(`- s000: ${"d".repeat(79)}…`);
    expect(chars(section)).toBeLessThanOrEqual(SKILL_CATALOG_MAX_CHARS);
  });

  it("第②步：从字典序末尾起改为只列名字，前面的保留 80 字符描述", () => {
    const section = skillCatalogSection(entries(80, 200));
    expect(chars(section)).toBeLessThanOrEqual(SKILL_CATALOG_MAX_CHARS);
    expect(section).toHaveLength(81);
    expect(section[1]).toBe(`- s000: ${"d".repeat(79)}…`);
    expect(section.at(-1)).toBe("- s079");
    // 前缀是带描述的、后缀是只列名的，中间不交错
    const firstNameOnly = section.findIndex((line, index) => index > 0 && !line.includes(":"));
    expect(section.slice(firstNameOnly).every((line) => !line.includes(":"))).toBe(true);
    // 少折一条就会超
    const lessFolded = [...section];
    lessFolded[firstNameOnly] = `- ${lessFolded[firstNameOnly]!.slice(2)}: ${"d".repeat(79)}…`;
    expect(chars(lessFolded)).toBeGreaterThan(SKILL_CATALOG_MAX_CHARS);
  });

  it("第③步：全部只列名仍超 → 从末尾省略名字，末行写 N more skills not listed", () => {
    const many = Array.from({ length: 100 }, (_, index) => ({
      name: `${"n".repeat(60)}${String(index).padStart(3, "0")}`,
      description: "d",
    }));
    const section = skillCatalogSection(many);
    expect(chars(section)).toBeLessThanOrEqual(SKILL_CATALOG_MAX_CHARS);
    const listed = section.length - 2;
    expect(section.at(-1)).toBe(skillCatalogOmittedLine(100 - listed));
    expect(section.at(-2)).toBe(`- ${many[listed - 1]!.name}`);
    expect(section.at(-1)).toContain("`read_skill` `query`");
  });

  it("确定性：输入顺序不影响输出", () => {
    const list = entries(90, 200);
    expect(skillCatalogSection([...list].reverse())).toEqual(skillCatalogSection(list));
  });
});
