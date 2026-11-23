// 用法：pnpm tokens:check —— 生成产物与 packages/design-tokens 是否一致（ADR-0184 决策 3）。
// 不写盘：在内存里重新生成、与盘上的产物逐字比，等价于「重新生成 + git diff --exit-code」，
// 但不会在闸里改动共享检出里的文件。手改产物、改源忘生成都在这里红。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { renderArtifactReadme, renderArtifactTokensCss } from "./artifact";
import { outputPath, OUTPUTS, renderOutput } from "./outputs";

// artifact README 的 token 引用（ADR-0184 决策 6）：引用了不存在的 token 名即红
try {
  renderArtifactReadme();
} catch (error) {
  process.stderr.write(`✗ ${(error as Error).message}\n`);
  process.exit(1);
}

const stale: string[] = [];
for (const relative of Object.keys(OUTPUTS) as (keyof typeof OUTPUTS)[]) {
  const onDisk = fs.existsSync(outputPath(relative))
    ? fs.readFileSync(outputPath(relative), "utf8")
    : "";
  if (onDisk !== (await renderOutput(relative))) stale.push(relative);
}

if (stale.length > 0) {
  process.stderr.write(
    [
      "✗ 生成的 design token 产物与 packages/design-tokens 不一致：",
      ...stale.map((relative) => `  - ${relative}`),
      "",
      "产物不许手改（文件头 GENERATED）。改值请改 packages/design-tokens，然后：",
      "  pnpm tokens:generate",
      "再提交源与产物。见 ADR-0184。",
      "",
    ].join("\n"),
  );
  process.exit(1);
}
// canvas 镜像的 token 不许脱离源（SIGLA-1847）：design/ 是 canvas 的只读镜像（ADR-0194），canvas 上手改 token
// 会被 design-pull 拉进来，而壳产物仍按源生成，设计稿与代码就此分叉。单向流 = 改源 → 生成 → 发布到 canvas → pull。
const MIRROR_TOKENS_CSS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../design/project/ds/berth/tokens.css",
);
// 品牌改名过渡（ADR-0304 修订）：镜像随 SIGLA-2419 才更名，在那之前按 codemod 同一映射比对；
// SIGLA-2419 拉回 sigla 版镜像后删掉 renameBrand 这一支。按 URL 动态加载（根脚本不是 workspace 包）。
const brandRename = new URL("../../../scripts/brand-rename.mjs", import.meta.url).href;
const { renameBrand } = (await import(brandRename)) as { renameBrand: (text: string) => string };
if (
  fs.existsSync(MIRROR_TOKENS_CSS) &&
  renameBrand(fs.readFileSync(MIRROR_TOKENS_CSS, "utf8")) !== renderArtifactTokensCss()
) {
  process.stderr.write(
    [
      "✗ canvas 镜像 design/project/ds/berth/tokens.css 与 packages/design-tokens 生成结果不一致。",
      "",
      "token 只改 packages/design-tokens，不在 canvas 上手改（ADR-0184 Addendum）。canvas 上改过的值先回写源，然后：",
      "  pnpm tokens:generate && pnpm --filter @sigla/design-system build",
      "把 dist/project/tokens.css 发到 canvas 的 project/ds/berth/tokens.css（tokens.json 同发 DS artifact），再跑 design-pull。",
      "",
    ].join("\n"),
  );
  process.exit(1);
}

process.stdout.write(`✓ design token 产物与源一致（${Object.keys(OUTPUTS).length} 个）\n`);
