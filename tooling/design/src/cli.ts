import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { DESIGN_CHECKS, checkDesign } from "./check.ts";
import { generateDesign } from "./generate.ts";

// pnpm design:check / design:generate 的入口：仓库根固定为本文件往上三级。
const root = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
const command = process.argv[2];

if (command === "generate") {
  generateDesign(root, { format: join(root, "node_modules/.bin/oxfmt") });
  console.log("已从 docs/design/manifest.json 重写 docs/design/README.md 的生成区块。");
} else if (command === "check") {
  const problems = checkDesign(root);
  if (problems.length > 0) {
    console.error(`design:check 发现 ${problems.length} 个问题：`);
    for (const problem of problems) console.error(`  [${problem.check}] ${problem.message}`);
    process.exit(1);
  }
  console.log(`design:check 通过（${DESIGN_CHECKS.map((check) => check.name).join("、")}）。`);
} else {
  console.error("用法：node tooling/design/src/cli.ts check|generate");
  process.exit(2);
}
