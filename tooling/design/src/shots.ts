import { DESIGN_DIR, type Board } from "./boards.ts";
import { stateValues, type BoardEntry } from "./manifest.ts";

/**
 * 导出物目录：提交的 `<Board>.spec.md`，以及 `pnpm design:render` 渲染到 `<Board>/` 下的状态截图。
 * 截图是构建产物（gitignore），随时可从画板源码重新生成，所以不登记、不比哈希。
 */
export const EXPORT_DIR = `${DESIGN_DIR}/export`;
/** 画板没有 theme 属性时，截图文件名里的主题段。 */
export const FIXED_THEME = "fixed";

export const specPath = (board: string) => `${EXPORT_DIR}/${board}.spec.md`;
export const shotsDir = (board: string) => `${EXPORT_DIR}/${board}`;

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

/**
 * `pnpm design:render` 默认渲染的状态：manifest 记了状态的画板按 `expectedShots`；
 * 没有 manifest 记录的画板（共享组件等）渲染默认状态 × 每个主题。
 */
export function renderStates(board: Board, entries: BoardEntry[]): Shot[] {
  const shots = expectedShots(board, entries);
  if (shots.length > 0) return shots;
  const themes = board.themes.length > 0 ? board.themes : [FIXED_THEME];
  return themes.map((theme) => ({ file: `default.${sanitize(theme)}.png`, state: {}, theme }));
}

/** 命令行 `--state axis=value` 指定的单个状态。 */
export function customShot(state: Record<string, string>, theme: string): Shot {
  const combo = Object.entries(state);
  return { file: `${slugOf(combo)}.${sanitize(theme)}.png`, state, theme };
}
