import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { attrLine, type BoardSource, type Snippet } from "./board-source.ts";
import { DESIGN_DIR } from "./boards.ts";

/**
 * 画板里的字面色值。只看样式位置：style / fill / stroke 等颜色属性、`data-props`、`<style>` 正文、
 * 脚本里的字符串（画板在脚本里拼样式）。模板文案不看，避免把「PR #128」当成颜色。
 */
export type LiteralColor = { value: string; line: number };

/** 已有的字面色值基线：画板 → 值 → 处数。只许变少，不许变多。 */
export const LITERAL_BASELINE_PATH = `${DESIGN_DIR}/literal-colors.baseline.json`;

const COLOR_ATTRIBUTES = new Set(["style", "fill", "stroke", "data-props", "bgcolor"]);

// CSS 具名颜色（不含 transparent、currentcolor、inherit 这类非字面值）。
const NAMED = (
  "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown " +
  "burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan " +
  "darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid " +
  "darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet " +
  "deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro " +
  "ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki " +
  "lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow " +
  "lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray " +
  "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine " +
  "mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise " +
  "mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab " +
  "orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru " +
  "pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown " +
  "seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan " +
  "teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
).split(" ");

const COLOR_PATTERN = new RegExp(
  [
    // #rgb / #rgba / #rrggbb / #rrggbbaa；前面不能是 url( 片段引用或实体、标识符。
    String.raw`(?<![\w&]|url\()#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])`,
    String.raw`(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)`,
    String.raw`(?<![\w$.#-])(?:${NAMED.join("|")})(?![\w(-])`,
  ].join("|"),
  "gi",
);

/** 文本里是否含字面色值。 */
export function hasLiteralColor(text: string): boolean {
  return [...text.matchAll(COLOR_PATTERN)].length > 0;
}

const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, "");

function scan(snippet: Snippet): LiteralColor[] {
  const found: LiteralColor[] = [];
  for (const match of snippet.text.matchAll(COLOR_PATTERN)) {
    const before = snippet.text.slice(0, match.index);
    found.push({
      value: normalize(match[0]),
      line: snippet.line + (before.match(/\n/g)?.length ?? 0),
    });
  }
  return found;
}

/** 找出画板里的全部字面色值，按行号排序。 */
export function findLiteralColors(source: BoardSource): LiteralColor[] {
  const snippets: Snippet[] = [...source.styles, ...source.scriptStrings];
  for (const element of source.elements) {
    for (const { name, value } of element.attrs) {
      if (COLOR_ATTRIBUTES.has(name) || name.endsWith("color")) {
        snippets.push({ text: value, line: attrLine(element, name) });
      }
    }
  }
  return snippets.flatMap(scan).toSorted((a, b) => a.line - b.line);
}

export function countLiteralColors(colors: LiteralColor[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { value } of colors) counts[value] = (counts[value] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).toSorted(([a], [b]) => a.localeCompare(b)));
}

export const literalBaselineSchema = z.strictObject({
  $comment: z.string().optional(),
  boards: z.record(z.string(), z.record(z.string(), z.int().positive())),
});

export type LiteralBaseline = z.infer<typeof literalBaselineSchema>;

export type BaselineRead =
  | { ok: true; baseline: LiteralBaseline }
  | { ok: false; problems: string[] };

export function readLiteralBaseline(root: string): BaselineRead {
  const path = join(root, LITERAL_BASELINE_PATH);
  if (!existsSync(path)) return { ok: true, baseline: { boards: {} } };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { ok: false, problems: [`${LITERAL_BASELINE_PATH} 不是合法 JSON：${String(error)}`] };
  }
  const parsed = literalBaselineSchema.safeParse(raw);
  if (parsed.success) return { ok: true, baseline: parsed.data };
  return {
    ok: false,
    problems: parsed.error.issues.map(
      (issue) => `${LITERAL_BASELINE_PATH} ${issue.path.join(".") || "(根)"}：${issue.message}`,
    ),
  };
}

const BASELINE_COMMENT =
  "SIGO-135 起画板不许写字面色值。这里记的是当时已有的存量，只许变少：清掉后运行 pnpm design:baseline 收紧，不要手加条目。";

/**
 * 按当前画板收紧基线：每个值取「基线处数」与「现有处数」的较小值，清零的删掉。
 * 永远不会放宽，新写的字面色值只能改成 token。
 */
export function shrinkLiteralBaseline(
  root: string,
  current: Record<string, Record<string, number>>,
): LiteralBaseline {
  const read = readLiteralBaseline(root);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  const boards: LiteralBaseline["boards"] = {};
  for (const [board, allowed] of Object.entries(read.baseline.boards).toSorted(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const kept: Record<string, number> = {};
    for (const [value, count] of Object.entries(allowed)) {
      const now = Math.min(count, current[board]?.[value] ?? 0);
      if (now > 0) kept[value] = now;
    }
    if (Object.keys(kept).length > 0) boards[board] = kept;
  }
  const baseline = { $comment: BASELINE_COMMENT, boards };
  writeFileSync(join(root, LITERAL_BASELINE_PATH), `${JSON.stringify(baseline, null, 2)}\n`);
  return baseline;
}

/** 只用于首次建立基线（SIGO-135 迁移）：把当前存量原样写入。 */
export function writeLiteralBaseline(
  root: string,
  current: Record<string, Record<string, number>>,
): void {
  const boards = Object.fromEntries(
    Object.entries(current)
      .filter(([, counts]) => Object.keys(counts).length > 0)
      .toSorted(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(
    join(root, LITERAL_BASELINE_PATH),
    `${JSON.stringify({ $comment: BASELINE_COMMENT, boards }, null, 2)}\n`,
  );
}
