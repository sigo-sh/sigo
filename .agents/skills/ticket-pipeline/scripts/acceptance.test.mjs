// AC 小节：audit 数勾选框、close 勾选框，共用同一个小节边界
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import { acceptanceSection, isMergeGate, tickAcceptance } from "./acceptance.mjs";

const SIG_10 = JSON.parse(
  fs.readFileSync(new URL("./fixtures/multica/SIG-10.get.json", import.meta.url), "utf8"),
).description;

const BODY = [
  "## What to build",
  "",
  "- [ ] 正文里的清单不算 AC",
  "",
  "## Acceptance criteria",
  "",
  "- [ ] 第一条",
  "- [x] 已勾的保持原样",
  "  - [ ] 嵌套也算",
  "",
  "## Blocked by",
  "",
  "- [ ] 不在 AC 小节",
].join("\n");

describe("acceptanceSection", () => {
  it("只取 AC 标题到下一个同级标题之间", () => {
    assert.equal(
      acceptanceSection(BODY),
      ["", "- [ ] 第一条", "- [x] 已勾的保持原样", "  - [ ] 嵌套也算", ""].join("\n"),
    );
  });

  it("找不到 AC 小节退回全文", () => {
    assert.equal(acceptanceSection("- [ ] a"), "- [ ] a");
  });
});

describe("tickAcceptance", () => {
  it("只勾 AC 小节内的框，其余逐字不变", () => {
    const { description, ticked } = tickAcceptance(BODY);
    assert.equal(ticked, 2);
    assert.equal(
      description,
      BODY.replace("- [ ] 第一条", "- [x] 第一条").replace("  - [ ] 嵌套也算", "  - [x] 嵌套也算"),
    );
  });

  it("全已勾时不改动", () => {
    const once = tickAcceptance(BODY).description;
    assert.deepEqual(tickAcceptance(once), { description: once, ticked: 0 });
  });

  it("真实票 SIG-10：5 条未勾全部勾上，勾后小节内不剩空框", () => {
    const { description, ticked } = tickAcceptance(SIG_10);
    assert.equal(ticked, 5);
    assert.doesNotMatch(acceptanceSection(description), /- \[ \]/);
  });
});

describe("合入闸 AC", () => {
  const GATED = [
    "## Acceptance criteria",
    "",
    "- [ ] 第一条",
    "- [ ] `pnpm check` 绿",
    "- [ ] CI `ci-ok` 绿",
  ].join("\n");

  it("isMergeGate 认 pnpm check / ci-ok，不认普通条目", () => {
    assert.equal(isMergeGate("- [ ] `pnpm check` 绿"), true);
    assert.equal(isMergeGate("- [ ] CI `ci-ok` 绿"), true);
    assert.equal(isMergeGate("- [ ] 第一条"), false);
  });

  it("默认（子票收尾）跳过合入闸行", () => {
    const { description, ticked } = tickAcceptance(GATED);
    assert.equal(ticked, 1);
    assert.match(description, /- \[ \] `pnpm check` 绿/);
    assert.match(description, /- \[ \] CI `ci-ok` 绿/);
  });

  it("only: gate 只勾合入闸行", () => {
    const { description, ticked } = tickAcceptance(GATED, { only: "gate" });
    assert.equal(ticked, 2);
    assert.match(description, /- \[ \] 第一条/);
    assert.doesNotMatch(description, /- \[ \] .*(pnpm check|ci-ok)/);
  });
});
