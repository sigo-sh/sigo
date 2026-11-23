/* eslint-disable no-console -- 一次性生成脚本，需要在终端打印产物 */
// 把「Sigla」用品牌字体 Sigla Sans Bold 描成路径，写进 src/wordmark.ts。
// 字形是设计资产，不进构建：改字体或字距后重跑 `pnpm -F @sigla/brand gen:wordmark`，产物入库。
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import opentype from "opentype.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const fontPath = join(root, "apps/web/src/assets/font/Sigla-Sans-Bold.ttf");

const TEXT = "Sigla";
/** 锁版高 26（与挖空标同高）；字号取 21，字母 cap height 落在标高的六成上下。 */
const LOCKUP_HEIGHT = 26;
const FONT_PX = 21;

const buf = await readFile(fontPath);
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const upm = font.unitsPerEm;
// 以字体单位取路径：字号 = unitsPerEm，基线在 y = 0
const path = font.getPath(TEXT, 0, 0, upm);
const d = path.toPathData(1);
const advance = font.getAdvanceWidth(TEXT, upm);
const capHeight = (font.tables["os2"] as { sCapHeight?: number }).sCapHeight ?? upm * 0.7;
const scale = FONT_PX / upm;
// 让 cap 在锁版高度里垂直居中
const baseline = Math.round(((LOCKUP_HEIGHT + capHeight * scale) / 2) * 100) / 100;

const out = `// 由 scripts/gen-wordmark.ts 生成，勿手改。字体：Sigla Sans Bold，文本「${TEXT}」。
/** 「Sigla」字标路径（字体单位，基线 y = 0）与锁版里的排版参数。 */
export const WORDMARK = {
  d: ${JSON.stringify(d)},
  /** 前进宽（字体单位） */
  advance: ${Math.round(advance)},
  /** 字体单位 → 锁版像素的缩放 */
  capScale: ${scale},
  /** 锁版里的基线 y */
  baseline: ${baseline},
} as const;
`;
await writeFile(join(here, "..", "src", "wordmark.ts"), out);
console.log(
  `✓ wordmark: upm=${upm} advance=${Math.round(advance)} capHeight=${capHeight} baseline=${baseline}`,
);
/* eslint-enable no-console -- 配对 file-level disable */
