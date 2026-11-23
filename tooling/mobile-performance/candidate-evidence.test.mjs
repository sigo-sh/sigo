import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";

const EVIDENCE_PATH = new URL("./evidence/SIGLA-581-candidate.json", import.meta.url);
const REPO_ROOT = new URL("../../", import.meta.url);
const ALLOWED_LEVELS = new Set(["real", "synthetic", "partial", "omitted"]);

// 证据 JSON 是被 SIGLA-582 验收用 SHA256 钉死的冻结产物——改一个字节就毁掉防篡改链，
// 所以引证漂移只能在这里消化。SIGLA-633（f2c2bf65a）把回放驱动从 Maestro 换成
// agent-device，三份 journey yaml 随之删除、改为逐市场展开的 .ad；退役路径在此重定向到
// 继任者，并**仍然**要求继任者真实存在（不是放过这条检查）。
// SIGLA-947 删掉腐烂的 sigla-578 Maestro flow（Maestro 已冻结，不修），无继任脚本；
// 重定向到逐条记录它当时实跑结论的 SIGLA-581.md。
const RETIRED_SOURCES = new Map([
  [
    "apps/mobile/.maestro/sigla-578-display-lifecycle.devclient.yaml",
    ["tooling/mobile-performance/SIGLA-581.md"],
  ],
  [
    "tooling/mobile-performance/journey.yaml",
    [
      "tooling/mobile-performance/journey.BTC.ad",
      "tooling/mobile-performance/journey.HYPE-USDC.ad",
    ],
  ],
  [
    "tooling/mobile-performance/sigla-580-journey.yaml",
    [
      "tooling/mobile-performance/sigla-580-journey.BTC.ad",
      "tooling/mobile-performance/sigla-580-journey.HYPE-USDC.ad",
    ],
  ],
]);

test("SIGLA-581 候选证据逐条覆盖父票 50 个用户故事", async () => {
  const evidence = JSON.parse(await readFile(EVIDENCE_PATH, "utf8"));
  const storyIds = evidence.stories.map(({ id }) => id);

  assert.equal(evidence.issue, "SIGLA-581");
  assert.deepEqual(
    storyIds,
    Array.from({ length: 50 }, (_, index) => index + 1),
  );

  for (const story of evidence.stories) {
    assert.ok(ALLOWED_LEVELS.has(story.level), `用户故事 ${story.id} 的证据等级无效`);
    assert.ok(story.summary.trim(), `用户故事 ${story.id} 缺少结论`);
    assert.ok(story.sources.length > 0, `用户故事 ${story.id} 缺少证据或缺口来源`);

    for (const source of story.sources.filter((value) => value.includes("/"))) {
      for (const path of RETIRED_SOURCES.get(source) ?? [source]) {
        await stat(new URL(path, REPO_ROOT));
      }
    }
  }
});

test("SIGLA-581 候选证据不会把物理真机缺口标成已实测", async () => {
  const evidence = JSON.parse(await readFile(EVIDENCE_PATH, "utf8"));
  const physicalStories = new Set([1, 2, 3, 42, 43, 44, 45, 46]);

  for (const story of evidence.stories) {
    if (physicalStories.has(story.id)) {
      assert.notEqual(story.level, "real", `用户故事 ${story.id} 仍需 iPhone 17 真机证据`);
    }
  }
});
