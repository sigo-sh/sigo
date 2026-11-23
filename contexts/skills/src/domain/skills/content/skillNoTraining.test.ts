import { describe, expect, it } from "vitest";

import { taintHasNoTrainingContent } from "./skillNoTraining";

describe("skill 版本的不可训练内容（ADR-0307 §7.6 不变量 2）", () => {
  it("污染来源含 Gmail → 不可训练；网页 / Notion / 导入不算", () => {
    expect(
      taintHasNoTrainingContent([
        { kind: "web", ref: "coindesk.com" },
        { kind: "connector", connector: "gmail", ref: "alerts@x.com" },
      ]),
    ).toBe(true);
    expect(
      taintHasNoTrainingContent([
        { kind: "web", ref: "coindesk.com" },
        { kind: "connector", connector: "notion", ref: "page" },
        { kind: "skill_import", ref: "paste" },
      ]),
    ).toBe(false);
    expect(taintHasNoTrainingContent([])).toBe(false);
  });
});
