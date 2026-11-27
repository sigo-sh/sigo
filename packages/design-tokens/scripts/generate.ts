import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { renderBoardStylesheets } from "../src/board.ts";
import { renderWebThemeCss } from "../src/css.ts";
import { renderMobileThemeArtifacts } from "../src/mobile.ts";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const repo = dirname(dirname(root));
const targets = [
  { path: "packages/design-tokens/src/theme.css", content: renderWebThemeCss() },
  ...renderMobileThemeArtifacts(),
  ...renderBoardStylesheets(),
];

if (process.argv.includes("--check")) {
  const stale: string[] = [];
  for (const target of targets) {
    let actual = "";
    try {
      actual = readFileSync(join(repo, target.path), "utf8");
    } catch {
      // 文件缺失按不同步处理。
    }
    if (actual !== target.content) stale.push(target.path);
  }
  if (stale.length > 0) {
    console.error(`生成物与 token 源不同步，运行 pnpm tokens:generate：\n${stale.join("\n")}`);
    process.exit(1);
  }
  console.log("生成物与 token 源同步。");
} else {
  for (const target of targets) {
    const path = join(repo, target.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, target.content);
    console.log(`已生成 ${target.path}`);
  }
}
