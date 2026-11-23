// 用法：pnpm --filter @sigla/design-system tokens
import fs from "node:fs";

import { outputPath, OUTPUTS, renderOutput } from "./outputs";

for (const relative of Object.keys(OUTPUTS) as (keyof typeof OUTPUTS)[]) {
  fs.writeFileSync(outputPath(relative), await renderOutput(relative));
  process.stdout.write(`${relative}\n`);
}
