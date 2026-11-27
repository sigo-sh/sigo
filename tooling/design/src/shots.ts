import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { hashSource } from "./board-source.ts";
import { DESIGN_DIR, type Board } from "./boards.ts";
import { stateValues, type BoardEntry, type Manifest } from "./manifest.ts";

/** 导出物目录：`<Board>.spec.md`，以及 `<Board>/` 下的状态截图和登记文件。 */
export const EXPORT_DIR = `${DESIGN_DIR}/export`;
export const SHOTS_RECORD = "shots.json";
/** 画板没有 theme 属性时，截图文件名里的主题段。 */
export const FIXED_THEME = "fixed";

export const specPath = (board: string) => `${EXPORT_DIR}/${board}.spec.md`;
export const shotsDir = (board: string) => `${EXPORT_DIR}/${board}`;
export const shotsRecordPath = (board: string) => `${shotsDir(board)}/${SHOTS_RECORD}`;

/** 一张应有的状态截图：manifest 的一组具体状态 × 一个主题。 */
export type Shot = { file: string; state: Record<string, string>; theme: string };

const sanitize = (value: string) => value.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");

function slugOf(state: [string, string][]): string {
  if (state.length === 0) return "default";
  return state.map(([axis, value]) => `${sanitize(axis)}-${sanitize(value)}`).join("__");
}

function product(axes: [string, string[]][]): [string, string][][] {
  return axes.reduce<[string, string][][]>(
    (combos, [axis, values]) =>
      combos.flatMap((combo) =>
        values.map((value): [string, string][] => [...combo, [axis, value]]),
      ),
    [[]],
  );
}

/**
 * 画板应有的截图。状态沿用 manifest 的记录口径：每条记录是一组状态，`a|b` 展开成具体取值；
 * 记录没写的属性保持画板默认值；不同平台的同一组状态只截一次。每组状态 × 每个主题一张。
 */
export function expectedShots(board: Board, entries: BoardEntry[]): Shot[] {
  const order = board.axes.map((axis) => axis.name);
  const seen = new Map<string, [string, string][]>();
  for (const entry of entries) {
    if (entry.board !== board.name) continue;
    const axes = Object.entries(entry.state)
      .toSorted(([a], [b]) => order.indexOf(a) - order.indexOf(b))
      .map(([axis, value]): [string, string[]] => [axis, stateValues(value)]);
    for (const combo of product(axes)) {
      const slug = slugOf(combo);
      if (!seen.has(slug)) seen.set(slug, combo);
    }
  }
  const themes = board.themes.length > 0 ? board.themes : [FIXED_THEME];
  return [...seen].flatMap(([slug, combo]) =>
    themes.map((theme) => ({
      file: `${slug}.${sanitize(theme)}.png`,
      state: Object.fromEntries(combo),
      theme,
    })),
  );
}

const hashSchema = z
  .string()
  .regex(/^sha256:[0-9a-f]{16}$/, { error: "写成 sha256:<16 位十六进制>" });

const shotRecordSchema = z.strictObject({
  file: z.string().regex(/^[\w.-]+\.png$/, { error: "file 是同目录下的 .png 文件名" }),
  state: z.record(z.string(), z.string()),
  theme: z.string().min(1),
  /** 截图时画板源码的哈希。 */
  source: hashSchema,
  /** PNG 文件本身的哈希，用来发现换了图却没登记。 */
  png: hashSchema,
});

export const shotsRecordSchema = z.strictObject({
  $comment: z.string().optional(),
  board: z.string().min(1),
  shots: z.array(shotRecordSchema),
});

export type ShotsRecord = z.infer<typeof shotsRecordSchema>;

export type ShotsRead =
  | { ok: true; record: ShotsRecord | undefined }
  | { ok: false; problems: string[] };

export function readShotsRecord(root: string, board: string): ShotsRead {
  const path = join(root, shotsRecordPath(board));
  if (!existsSync(path)) return { ok: true, record: undefined };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { ok: false, problems: [`${shotsRecordPath(board)} 不是合法 JSON：${String(error)}`] };
  }
  const parsed = shotsRecordSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map(
        (issue) => `${shotsRecordPath(board)} ${issue.path.join(".") || "(根)"}：${issue.message}`,
      ),
    };
  }
  if (parsed.data.board !== board) {
    return { ok: false, problems: [`${shotsRecordPath(board)} 的 board 应为 ${board}`] };
  }
  return { ok: true, record: parsed.data };
}

/** 截图目录里实际存在的 PNG 文件名。 */
export function pngFiles(root: string, board: string): string[] {
  const dir = join(root, shotsDir(board));
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(".png"))
    .toSorted();
}

export const pngHash = (root: string, board: string, file: string) =>
  hashSource(readFileSync(join(root, shotsDir(board), file)));

const RECORD_COMMENT =
  "生成产物：截完图后运行 pnpm design:shots <Board> 登记，勿手改。source 是截图时画板源码的哈希。";

/**
 * 登记一张画板目录里已有的截图。PNG 没变的保留原 source（截图时的源码哈希），
 * 新放入或替换过的 PNG 记为当前源码哈希；没有任何截图时删除登记文件。
 */
export function recordShots(
  root: string,
  board: Board,
  manifest: Manifest,
): { recorded: number; expected: number } {
  const expected = expectedShots(board, manifest.entries);
  const read = readShotsRecord(root, board.name);
  const previous = read.ok ? (read.record?.shots ?? []) : [];
  const present = new Set(pngFiles(root, board.name));
  const source = hashSource(readFileSync(join(root, DESIGN_DIR, board.file)));
  const shots = expected
    .filter((shot) => present.has(shot.file))
    .map((shot) => {
      const png = pngHash(root, board.name, shot.file);
      const before = previous.find((item) => item.file === shot.file);
      const shotSource = before?.png === png ? before.source : source;
      return { file: shot.file, state: shot.state, theme: shot.theme, source: shotSource, png };
    });
  const path = join(root, shotsRecordPath(board.name));
  if (shots.length === 0) {
    rmSync(path, { force: true });
  } else {
    mkdirSync(join(root, shotsDir(board.name)), { recursive: true });
    const record: ShotsRecord = { $comment: RECORD_COMMENT, board: board.name, shots };
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
  }
  return { recorded: shots.length, expected: expected.length };
}
