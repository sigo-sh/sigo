#!/usr/bin/env node
// 列出 canvas 某一页的 artboard 行布局，给新板定落点（design-ticket 第 1 步 / design-edit「新增 artboard」）。
// 用法：node scripts/design-rows.mjs <page-id> [canvas.json 路径，默认 design/project/canvas.json]
// 镜像可能比活稿旧：要落点准，传 Artifact read 存下来的活稿 canvas.json。
import { readFileSync } from "node:fs";

const ROW_GAP = 120; // 行间距，design-edit「新增 artboard」

const [page, file = "design/project/canvas.json"] = process.argv.slice(2);
const canvas = JSON.parse(readFileSync(file, "utf8"));
const pageIds = canvas.pages.map((p) => p.id);
if (!page || !pageIds.includes(page)) {
  console.error(`用法：design:rows <page-id> [canvas.json]\n可选页：${pageIds.join(" ")}`);
  process.exit(1);
}

const entries = Array.isArray(canvas.boards)
  ? canvas.boards.map((b) => [b.path, b])
  : Object.entries(canvas.boards);
const boards = entries
  .filter(([, b]) => b.page === page)
  .sort(([, a], [, b]) => a.y - b.y || a.x - b.x);
if (boards.length === 0) {
  process.stdout.write(`${page}：空页，新行 y=0` + "\n");
  process.exit(0);
}

// 按起始 y 分行：同一 y 的板算一行
const rows = new Map();
for (const [path, b] of boards) {
  const row = rows.get(b.y) ?? [];
  row.push([path, b]);
  rows.set(b.y, row);
}
for (const [y, row] of rows) {
  const bottom = Math.max(...row.map(([, b]) => b.y + b.h));
  const right = Math.max(...row.map(([, b]) => b.x + b.w));
  process.stdout.write(
    `y=${y}–${bottom}  ${row.length} 块  右缘 x=${right}  首块 ${row[0][0]}` + "\n",
  );
}
const pageBottom = Math.max(...boards.map(([, b]) => b.y + b.h));
const lowest = boards.find(([, b]) => b.y + b.h === pageBottom)[0];
process.stdout.write(
  `\n页底 y=${pageBottom}（${lowest}）→ 新行起始 y=${pageBottom + ROW_GAP}` + "\n",
);
