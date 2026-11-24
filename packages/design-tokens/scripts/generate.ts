import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { renderWebThemeCss } from "../src/css.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const target = join(root, "src", "theme.css");
const expected = renderWebThemeCss();

if (process.argv.includes("--check")) {
  let actual = "";
  try {
    actual = readFileSync(target, "utf8");
  } catch {
    // 文件缺失按不同步处理，下面统一报错。
  }
  if (actual !== expected) {
    console.error("theme.css 与 token 源不同步，运行 pnpm tokens:generate。");
    process.exit(1);
  }
  console.log("theme.css 与 token 源同步。");
} else {
  writeFileSync(target, expected);
  console.log(`已生成 ${target}`);
}
