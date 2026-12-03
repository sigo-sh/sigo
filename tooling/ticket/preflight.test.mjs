import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { test } from "vitest";

import { designPreflight, ticketPreflight } from "./preflight.mjs";

test("预检核对规格与源码、给出渲染命令，并保留设备未核实", () => {
  const root = mkdtempSync(join(tmpdir(), "sigo-preflight-"));
  try {
    mkdirSync(join(root, "docs/design/export"), { recursive: true });
    const hash = (s) => `sha256:${createHash("sha256").update(s).digest("hex").slice(0, 16)}`;
    writeFileSync(join(root, "docs/design/Board.dc.html"), "board");
    writeFileSync(
      join(root, "docs/design/export/Board.spec.md"),
      `- 源码哈希：\`${hash("board")}\`\n| x | dark | \`Board/a.dark.png\` |\n| x | light | \`Board/a.light.png\` |`,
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
    assert.match(report, /Board：源码 sha256:\w+；规格匹配/);
    assert.match(report, /2 张状态截图：pnpm design:render Board/);
    assert.match(report, /设备与平台可用性：未核实/);
    writeFileSync(join(root, "docs/design/Board.dc.html"), "changed");
    assert.match(designPreflight(root, ["Board"]), /规格不匹配，先 pnpm design:generate/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
