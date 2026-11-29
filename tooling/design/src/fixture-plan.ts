import { join } from "node:path";

import type { Board } from "./boards.ts";
import { parseFixture, type FixtureTarget } from "./fixtures.ts";
import type { Platform, Status } from "./manifest.ts";
import type { BoardEntry } from "./manifest.ts";
import { expectedShots, shotsDir } from "./shots.ts";

/**
 * 一条记录的每组状态 × 主题展开成一行对照项。
 * `auto` 行按 Gallery 页自动截图并出并排图；`manual` 行给出取图的命令或 skill。
 */
export type FixturePlanRow = {
  entryIndex: number;
  board: string;
  platform: Platform;
  status: Status;
  state: Record<string, string>;
  theme: string;
  /** 画板 PNG 的仓库相对路径；还没截时脚本会画占位。 */
  boardShot: string;
  fixture: FixtureTarget;
  kind: "auto" | "manual";
  /** Gallery 页地址；`auto` 行才有。 */
  url: string | undefined;
  selector: string | undefined;
  /** 手动取图的做法，或自动行缺少条件时的原因。 */
  note: string;
  command: string | undefined;
};

/**
 * Web Gallery 页里对应状态的那一块。manifest 只记页 id，具体选哪块由这里维护；
 * 选状态区块的演示区（`> div`），不带页面标题。新增 `gallery:` fixture 且页面结构或状态码不一致时补这一条。
 */
const GALLERY_SELECTORS: Record<string, (state: Record<string, string>) => string | undefined> = {
  "chat-thread": (state) =>
    state.requestMode === undefined
      ? undefined
      : `[data-gallery-state="requestMode=${state.requestMode}"] > div`,
  "request-card": (state) =>
    state.requestMode === undefined
      ? undefined
      : `[data-gallery-state="requestMode=${state.requestMode}"] > div`,
  "pane-card": (state) =>
    state.status === undefined ? undefined : `[data-gallery-state="status=${state.status}"] > div`,
  "pane-card-chat": (state) =>
    state.view !== "chat"
      ? undefined
      : `[data-gallery-state="view=chat requestMode=${state.requestMode ?? "keys"}"] > div`,
};

const shellQuote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

const stateText = (state: Record<string, string>) =>
  Object.entries(state)
    .map(([axis, value]) => `${axis}=${value}`)
    .join("，") || "默认";

function manualNote(target: FixtureTarget): { note: string; command: string | undefined } {
  switch (target.kind) {
    case "mobile-gallery":
      return {
        note: `mobile Gallery（sigo://dev/gallery）打开组件 ${target.component}，深浅主题各截一张`,
        command: "按 verify-mobile skill 启动模拟器并打开 sigo://dev/gallery",
      };
    case "e2e":
      return {
        note: `Playwright 用例「${target.title}」跑通后截图`,
        command: `pnpm exec playwright test --config tooling/tests/playwright.config.ts ${shellQuote(target.spec)} -g ${shellQuote(target.title)}`,
      };
    case "manual":
      return {
        note: `按 .agents/skills/${target.skill}/SKILL.md 实测截图`,
        command: `打开 .agents/skills/${target.skill}/SKILL.md`,
      };
    case "gallery":
      return {
        note: `Gallery 页 ${target.id} 需要先启动 Gallery 服务器（--gallery-origin）`,
        command: `pnpm exec vite build --config apps/web/vite.gallery.config.ts`,
      };
  }
}

/** 按 manifest 把受影响记录展开成对照清单；只收 implemented / partial 且有 fixture 的记录。 */
export function planFixtures(
  boards: Board[],
  entries: BoardEntry[],
  options: { boardNames?: readonly string[]; galleryOrigin?: string } = {},
): FixturePlanRow[] {
  const byName = new Map(boards.map((board) => [board.name, board]));
  const wanted = options.boardNames;
  const rows: FixturePlanRow[] = [];
  entries.forEach((entry, entryIndex) => {
    if (entry.status === "not-started" || entry.fixture === undefined) return;
    if (wanted !== undefined && wanted.length > 0 && !wanted.includes(entry.board)) return;
    const board = byName.get(entry.board);
    if (board === undefined) return;
    const parsed = parseFixture(entry.fixture);
    if (!parsed.ok) return;
    const target = parsed.target;
    for (const shot of expectedShots(board, [entry])) {
      const boardShot = `${shotsDir(board.name)}/${shot.file}`;
      if (target.kind === "gallery") {
        const selector = GALLERY_SELECTORS[target.id]?.(shot.state);
        const origin = options.galleryOrigin?.replace(/\/$/, "");
        if (origin === undefined) {
          const manual = manualNote(target);
          rows.push({
            entryIndex,
            board: board.name,
            platform: entry.platform,
            status: entry.status,
            state: shot.state,
            theme: shot.theme,
            boardShot,
            fixture: target,
            kind: "manual",
            url: undefined,
            selector,
            note: manual.note,
            command: manual.command,
          });
          continue;
        }
        if (selector === undefined) {
          rows.push({
            entryIndex,
            board: board.name,
            platform: entry.platform,
            status: entry.status,
            state: shot.state,
            theme: shot.theme,
            boardShot,
            fixture: target,
            kind: "manual",
            url: undefined,
            selector: undefined,
            note: `Gallery 页 ${target.id} 没有登记状态选择器，无法自动截取这一块`,
            command: undefined,
          });
          continue;
        }
        const galleryTheme = shot.theme === "fixed" ? "dark" : shot.theme;
        rows.push({
          entryIndex,
          board: board.name,
          platform: entry.platform,
          status: entry.status,
          state: shot.state,
          theme: shot.theme,
          boardShot,
          fixture: target,
          kind: "auto",
          url: `${origin}/gallery.html?entry=${target.id}&theme=${galleryTheme}`,
          selector,
          note: `${stateText(shot.state)}（${shot.theme}）`,
          command: undefined,
        });
        continue;
      }
      const manual = manualNote(target);
      rows.push({
        entryIndex,
        board: board.name,
        platform: entry.platform,
        status: entry.status,
        state: shot.state,
        theme: shot.theme,
        boardShot,
        fixture: target,
        kind: "manual",
        url: undefined,
        selector: undefined,
        note: manual.note,
        command: manual.command,
      });
    }
  });
  return rows;
}

/** fixture 已在 design:check 校验；这里只读前缀，解析失败的行由调用方跳过。 */
export const compareOutput = (outDir: string, row: FixturePlanRow) =>
  join(
    outDir,
    `${row.board}__${row.boardShot
      .split("/")
      .at(-1)!
      .replace(/\.png$/, "")}.compare.png`,
  );
