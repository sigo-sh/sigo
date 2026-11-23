import { describe, expect, it } from "vitest";

import type { OutcomeTemplate } from "./outcomeTemplate";
import { resolveOutcomePresentation } from "./outcomeTemplatePresentation";

// 官方模板代入规则的边界（夹具里没有的写法）。mainnet 模板的逐字标题由
// OutcomeInfoRepository.title.test.ts 对照官方卡片覆盖（SIGLA-975）。

function templatesOf(...templates: ReadonlyArray<OutcomeTemplate>) {
  return new Map(templates.map((template) => [template.id, template]));
}

const winner: OutcomeTemplate = {
  id: "headToHead",
  name: "{shortNameA} v {shortNameB} at {dateTime} UTC: {count} votes over {line}",
  keywords: [
    { name: "count", hint: "uInt" },
    { name: "dateTime", hint: "dateTime" },
    { name: "line", hint: "uDecimal" },
    { name: "shortNameA", hint: "shortString" },
    { name: "shortNameB", hint: "shortString" },
  ],
  role: { kind: "standaloneOutcome", sideNames: ["{shortNameA}", "{shortNameB}"] },
  category: undefined,
  description: "",
};
const fullFields =
  "count:1234567|dateTime:20261005-0800|line:12345.678|shortNameA:SK|shortNameB:MKOI";

describe("resolveOutcomePresentation", () => {
  it("按 hint 代入：uInt / uDecimal 加千分位（小数位原样），dateTime 前的 at 改 on、尾随 UTC 删掉", () => {
    const presentation = resolveOutcomePresentation({
      name: "template:headToHead",
      description: fullFields,
      sideSpecs: [{ name: "template:{shortNameA}" }, { name: "template:{shortNameB}" }],
      templates: templatesOf(winner),
    });

    expect(presentation.name).toMatch(
      /^SK v MKOI on Oct 5 at \d{1,2}:00 [AP]M: 1,234,567 votes over 12,345\.678$/,
    );
    expect(presentation.sideNames).toEqual(["SK", "MKOI"]);
  });

  it("dateTime 不是合法日历值时原样代入，不伪造日期", () => {
    const presentation = resolveOutcomePresentation({
      name: "template:headToHead",
      description: fullFields.replace("20261005-0800", "20260230-0800"),
      sideSpecs: [],
      templates: templatesOf(winner),
    });

    expect(presentation.name).toBe("SK v MKOI on 20260230-0800: 1,234,567 votes over 12,345.678");
  });

  it.each([
    ["keyword 缺值", "template:headToHead", "shortNameA:SK", "Head To Head"],
    ["模板缺失", "template:futureFamily", "", "Future Family"],
    ["空模板 id", "template:", "", "Outcome"],
  ])("%s 时退回人类化模板 id，两侧名按 wire 展开", (_label, name, description, expected) => {
    const presentation = resolveOutcomePresentation({
      name,
      description,
      sideSpecs: [{ name: "template:{shortNameA}" }, { name: "template:No" }],
      templates: templatesOf(winner),
    });

    expect(presentation.name).toBe(expected);
    expect(JSON.stringify(presentation)).not.toContain("template:");
  });

  it("非模板市场原样保留名字与 wire 两侧名", () => {
    const presentation = resolveOutcomePresentation({
      name: "Already readable",
      description: "",
      sideSpecs: [{ name: "Yes" }, { name: "No" }],
      templates: new Map(),
    });

    expect(presentation).toEqual({ name: "Already readable", sideNames: ["Yes", "No"] });
  });
});
