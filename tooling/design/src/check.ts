import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { readBoardSource, type BoardSource } from "./board-source.ts";
import { readBoards, type Board } from "./boards.ts";
import { canvasStylesheetsCurrent, canvasStylesheetsRecorded } from "./canvas-stylesheets.ts";
import { componentSpecs } from "./component-specs.ts";
import { hasExport } from "./exports.ts";
import { listAppFiles } from "./files.ts";
import { parseFixture, readFixtureSources, validateFixture } from "./fixtures.ts";
import {
  GENERATED_SECTIONS,
  README_PATH,
  markers,
  readSection,
  renderSections,
} from "./generate.ts";
import {
  LITERAL_BASELINE_PATH,
  countLiteralColors,
  findLiteralColors,
  readLiteralBaseline,
} from "./literal-colors.ts";
import { checksRadii, findLiteralRadii } from "./literal-radii.ts";
import { readManifest, stateValues, type Manifest } from "./manifest.ts";
import { boardsRender } from "./render-check.ts";
import { EXPORT_DIR, specPath } from "./shots.ts";
import { recordedHash, renderBoardSpec } from "./spec.ts";

/** 一项检查读到的仓库输入；manifest 校验失败时为 undefined，依赖它的检查跳过。 */
export type DesignContext = {
  root: string;
  boards: Board[];
  manifest: Manifest | undefined;
  /** 画板解析后的源码；一轮检查里每张画板只读、只解析一次。 */
  boardSource: (board: Board) => BoardSource;
};

/**
 * error 让 design:check 失败；warning 只提示，`--strict` 时也算失败。
 * 只有离线无法补齐的事（画布里的样式表没重新上传）用 warning。
 */
export type DesignLevel = "error" | "warning";

export type DesignProblem = { check: string; message: string; level: DesignLevel };

/**
 * design:check 的一项检查。新增检查（导出物哈希、画板字面色值等）实现这个接口并追加到
 * `DESIGN_CHECKS`，CLI、单测入口 `checkDesign` 和 `pnpm check` 自动带上。
 */
export type DesignCheck = {
  name: string;
  level?: DesignLevel;
  run: (context: DesignContext) => string[];
};

const boardsReadable: DesignCheck = {
  name: "boards",
  run: ({ root }) => readBoards(root).problems,
};

const manifestSchema: DesignCheck = {
  name: "manifest-schema",
  run: ({ root }) => {
    const read = readManifest(root);
    return read.ok ? [] : read.problems;
  },
};

/** 每张画板都有记录；每个状态属性的每个取值都被某条记录覆盖；记录不引用不存在的画板或取值。 */
const boardCoverage: DesignCheck = {
  name: "coverage",
  run: ({ boards, manifest }) => {
    if (!manifest) return [];
    const problems: string[] = [];
    const byName = new Map(boards.map((board) => [board.name, board]));
    const seen = new Set<string>();
    manifest.entries.forEach((entry, index) => {
      const at = `entries[${index}]（${entry.board} · ${entry.platform}）`;
      const board = byName.get(entry.board);
      if (!board) {
        problems.push(`${at}：画板 ${entry.board}.dc.html 不存在`);
        return;
      }
      const axes = new Map(board.axes.map((axis) => [axis.name, axis.options]));
      for (const [axis, value] of Object.entries(entry.state)) {
        const options = axes.get(axis);
        if (!options) {
          problems.push(
            `${at}：state.${axis} 不是画板的状态属性（可选：${[...axes.keys()].join("、") || "无"}）`,
          );
          continue;
        }
        for (const option of stateValues(value)) {
          if (!options.includes(option)) {
            problems.push(
              `${at}：state.${axis}=${option} 不在画板取值里（${options.join(" / ")}）`,
            );
          }
        }
      }
      const key = JSON.stringify([
        entry.board,
        entry.platform,
        Object.entries(entry.state).toSorted(([a], [b]) => a.localeCompare(b)),
      ]);
      if (seen.has(key)) problems.push(`${at}：与前面的记录重复（同画板、平台、状态）`);
      seen.add(key);
    });
    for (const board of boards) {
      const entries = manifest.entries.filter((entry) => entry.board === board.name);
      if (entries.length === 0) {
        problems.push(`画板 ${board.file} 在 manifest 里没有记录`);
        continue;
      }
      for (const axis of board.axes) {
        const covered = new Set(
          entries.flatMap((entry) => {
            const value = entry.state[axis.name];
            return value === undefined ? [] : stateValues(value);
          }),
        );
        const missing = axis.options.filter((option) => !covered.has(option));
        if (missing.length > 0) {
          problems.push(
            `画板 ${board.file} 的状态 ${axis.name}=${missing.join(" / ")} 在 manifest 里没有记录`,
          );
        }
      }
    }
    return problems;
  },
};

/** 已实现或部分实现的记录要指向真实的组件导出或路由；没开始的可以不写。 */
const targetsExist: DesignCheck = {
  name: "targets",
  run: ({ root, manifest }) => {
    if (!manifest) return [];
    const problems: string[] = [];
    let appSources: string[] | undefined;
    manifest.entries.forEach((entry, index) => {
      const at = `entries[${index}]（${entry.board} · ${entry.platform}）`;
      const { component, route } = entry.target;
      if (entry.status !== "not-started" && !component && !route) {
        problems.push(`${at}：状态为 ${entry.status}，target 要写 component 或 route`);
      }
      if (component) {
        const [path = "", name = ""] = component.split("#");
        const file = join(root, path);
        if (!existsSync(file)) {
          problems.push(`${at}：组件文件 ${path} 不存在`);
        } else {
          const source = readFileSync(file, "utf8");
          if (!hasExport(source, name)) {
            problems.push(`${at}：${path} 没有导出 ${name}`);
          }
        }
      }
      if (route) {
        // 路由按字面量出现在某个 app 源码里判断存在。
        appSources ??= listAppFiles(
          root,
          (name) => /\.(?:ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name),
        ).map((file) => readFileSync(join(root, file), "utf8"));
        const literal = new RegExp(
          String.raw`["'\`]${route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'\`]`,
        );
        if (!appSources.some((source) => literal.test(source))) {
          problems.push(`${at}：路由 ${route} 没有出现在任何 apps/*/src 源码里`);
        }
      }
    });
    return problems;
  },
};

/**
 * implemented / partial 必须指向真实实现截图来源（Gallery 页、Playwright 用例或需要实测的 skill），
 * not-started 不能写，防止指向还不存在的实现。
 */
const fixturesExist: DesignCheck = {
  name: "fixtures",
  run: ({ root, manifest }) => {
    if (!manifest) return [];
    const problems: string[] = [];
    let sources: ReturnType<typeof readFixtureSources> | undefined;
    manifest.entries.forEach((entry, index) => {
      const at = `entries[${index}]（${entry.board} · ${entry.platform}）`;
      if (entry.status === "not-started") {
        if (entry.fixture !== undefined) {
          problems.push(
            `${at}：状态为 not-started，不能写 fixture（${entry.fixture}）；实现后再指过去`,
          );
        }
        return;
      }
      if (entry.fixture === undefined) {
        problems.push(
          `${at}：状态为 ${entry.status}，fixture 要指向实现截图来源（gallery: / mobile-gallery: / e2e: / manual:）`,
        );
        return;
      }
      const parsed = parseFixture(entry.fixture);
      if (!parsed.ok) {
        problems.push(`${at}：${parsed.problem}（收到 ${entry.fixture}）`);
        return;
      }
      sources ??= readFixtureSources(root);
      for (const problem of validateFixture(root, parsed.target, sources)) {
        problems.push(`${at}：${problem}`);
      }
    });
    return problems;
  },
};

/** 去掉表格对齐空白后比较，对齐交给 oxfmt；内容任何改动都会被发现。 */
function normalize(markdown: string): string {
  return markdown
    .trim()
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("|")) return trimmed;
      return trimmed
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim().replace(/^:?-+:?$/, "-"))
        .join("|");
    })
    .filter((line) => line !== "")
    .join("\n");
}

const readmeInSync: DesignCheck = {
  name: "readme",
  run: ({ root, boards, manifest }) => {
    if (!manifest) return [];
    const path = join(root, README_PATH);
    if (!existsSync(path)) return [`缺少 ${README_PATH}`];
    const readme = readFileSync(path, "utf8");
    const expected = renderSections(boards, manifest);
    return GENERATED_SECTIONS.flatMap((section) => {
      const actual = readSection(readme, section);
      const { start, end } = markers(section);
      if (actual === undefined) return [`${README_PATH} 缺少生成区块 ${start} … ${end}`];
      const body = actual.replace(/<!--[\s\S]*?-->/g, "");
      return normalize(body) === normalize(expected[section])
        ? []
        : [
            `${README_PATH} 的 ${section} 区块与 manifest 不一致，运行 pnpm design:generate（不要手改）`,
          ];
    });
  },
};

const GENERATE_HINT = "运行 pnpm design:generate 重新导出";

/** 每张画板都有 spec.md，记录的源码哈希等于画板当前哈希，内容等于按当前源码和 manifest 生成的结果。 */
const specsInSync: DesignCheck = {
  name: "exports",
  run: ({ root, boards, manifest, boardSource }) => {
    const problems: string[] = [];
    for (const board of boards) {
      const path = join(root, specPath(board.name));
      if (!existsSync(path)) {
        problems.push(`缺少 ${specPath(board.name)}，${GENERATE_HINT}`);
        continue;
      }
      const spec = readFileSync(path, "utf8");
      const source = boardSource(board);
      const recorded = recordedHash(spec);
      if (recorded !== source.hash) {
        problems.push(
          `${specPath(board.name)} 记录的源码哈希 ${recorded ?? "（缺失）"} 与 ${board.file} 当前的 ${source.hash} 不一致：画板改了但没重新导出，${GENERATE_HINT}`,
        );
      } else if (manifest && spec !== renderBoardSpec(board, source, manifest.entries)) {
        problems.push(
          `${specPath(board.name)} 与画板源码或 manifest 生成的结果不一致（手改过，或 manifest 变了），${GENERATE_HINT}（不要手改）`,
        );
      }
    }
    const names = new Set(boards.map((board) => board.name));
    const dir = join(root, EXPORT_DIR);
    if (existsSync(dir)) {
      for (const file of readdirSync(dir).filter((name) => name.endsWith(".spec.md"))) {
        const name = file.slice(0, -".spec.md".length);
        if (!names.has(name))
          problems.push(`${EXPORT_DIR}/${file} 对应的画板不存在，${GENERATE_HINT}`);
      }
    }
    return problems;
  },
};

/**
 * 画板不写字面色值；SIGO-135 之前的存量记在基线里，只许变少。
 * 「品牌」分组画的是标识本身：标识配色是资产的固定色，不跟深浅主题走，不按这条检查（SIGO-275）。
 */
const noLiteralColors: DesignCheck = {
  name: "literal-colors",
  run: ({ root, boards, boardSource }) => {
    const read = readLiteralBaseline(root);
    if (!read.ok) return read.problems;
    const problems: string[] = [];
    const names = new Set(boards.map((board) => board.name));
    for (const board of boards) {
      if (board.group === "品牌") continue;
      const colors = findLiteralColors(boardSource(board));
      const counts = countLiteralColors(colors);
      const allowed = read.baseline.boards[board.name] ?? {};
      for (const [value, count] of Object.entries(counts)) {
        const limit = allowed[value] ?? 0;
        if (count <= limit) continue;
        const lines = colors.filter((color) => color.value === value).map((color) => color.line);
        problems.push(
          `${board.file} 写了字面色值 ${value}（第 ${lines.join("、")} 行${limit > 0 ? `，基线只允许 ${limit} 处` : ""}）：改用 design-tokens 生成的 var(--…)`,
        );
      }
      for (const [value, limit] of Object.entries(allowed)) {
        if ((counts[value] ?? 0) < limit) {
          problems.push(
            `${board.file} 的字面色值 ${value} 已减少到 ${counts[value] ?? 0} 处，基线还记着 ${limit} 处：运行 pnpm design:baseline 收紧 ${LITERAL_BASELINE_PATH}`,
          );
        }
      }
    }
    for (const board of Object.keys(read.baseline.boards)) {
      if (!names.has(board)) {
        problems.push(
          `${LITERAL_BASELINE_PATH} 里的画板 ${board} 不存在：运行 pnpm design:baseline 收紧`,
        );
      }
    }
    return problems;
  },
};

/** Desktop / Web 画板的圆角一律写 `var(--radius-*)`，不写字面量（决策 0056）。 */
const noLiteralRadii: DesignCheck = {
  name: "literal-radii",
  run: ({ boards, boardSource }) => {
    const problems: string[] = [];
    for (const board of boards) {
      const source = boardSource(board);
      if (!checksRadii(board, source)) continue;
      for (const { value, line } of findLiteralRadii(board, source)) {
        problems.push(
          `${board.file} 第 ${line} 行写了字面圆角 ${value}：改用 var(--radius-panel|card|row|inner|bubble|tile|capsule)`,
        );
      }
    }
    return problems;
  },
};

/** design:check 的全部检查项，按顺序执行。追加新检查项只改这里。 */
export const DESIGN_CHECKS: DesignCheck[] = [
  boardsReadable,
  manifestSchema,
  boardCoverage,
  targetsExist,
  fixturesExist,
  readmeInSync,
  specsInSync,
  noLiteralColors,
  noLiteralRadii,
  boardsRender,
  componentSpecs,
  canvasStylesheetsRecorded,
  canvasStylesheetsCurrent,
];

export function checkDesign(root: string, checks: DesignCheck[] = DESIGN_CHECKS): DesignProblem[] {
  const read = readManifest(root);
  const sources = new Map<string, BoardSource>();
  const context: DesignContext = {
    root,
    boards: readBoards(root).boards,
    manifest: read.ok ? read.manifest : undefined,
    boardSource: (board) => {
      let source = sources.get(board.file);
      if (!source) {
        source = readBoardSource(root, board.file);
        sources.set(board.file, source);
      }
      return source;
    },
  };
  return checks.flatMap((check) =>
    check.run(context).map((message) => ({
      check: check.name,
      message,
      level: check.level ?? "error",
    })),
  );
}
