import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "vitest";

import { designPreflight, ticketPreflight } from "./preflight.mjs";

test("预检区分缺图、登记匹配和过期，并保留权限未核实", () => {
  const root = mkdtempSync(join(tmpdir(), "sigo-preflight-"));
  try {
    const dir = join(root, "docs/design/export/Board");
    mkdirSync(dir, { recursive: true });
    const hash = (s) => `sha256:${createHash("sha256").update(s).digest("hex").slice(0, 16)}`;
    writeFileSync(join(root, "docs/design/Board.dc.html"), "board");
    writeFileSync(
      join(root, "docs/design/export/Board.spec.md"),
      `- 源码哈希：\`${hash("board")}\`\n| x | dark | \`Board/a.dark.png\` |\n| x | light | \`Board/a.light.png\` |`,
    );
    writeFileSync(join(dir, "a.dark.png"), "png");
    writeFileSync(
      join(dir, "shots.json"),
      JSON.stringify({
        board: "Board",
        shots: [{ file: "a.dark.png", source: hash("board"), png: hash("png") }],
      }),
    );
    const { boards, plan } = ticketPreflight(root, { description: "对照 Board 画板及 Herdr App" });
    assert.deepEqual(boards, ["Board"]);
    assert.equal(plan, true);
    assert.deepEqual(ticketPreflight(root, { description: "BoardExtra" }), {
      boards: [],
      plan: false,
      designReview: false,
    });
    const report = designPreflight(root, boards);
    assert.match(report, /a.dark.png：已登记且源码匹配/);
    assert.match(report, /a.light.png：缺 PNG/);
    assert.match(report, /画布权限.*未核实/);
    writeFileSync(join(dir, "a.dark.png"), "changed");
    assert.match(designPreflight(root, ["Board"]), /未登记、文件变化或源码过期/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
