import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { readBoardSource } from "./board-source.ts";
import { readBoards, type Board } from "./boards.ts";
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
import { readManifest, stateValues, type Manifest } from "./manifest.ts";
import {
  EXPORT_DIR,
  SHOTS_RECORD,
  expectedShots,
  pngFiles,
  pngHash,
  readShotsRecord,
  shotsDir,
  specPath,
} from "./shots.ts";
import { recordedHash, renderBoardSpec } from "./spec.ts";

/** 一项检查读到的仓库输入；manifest 校验失败时为 undefined，依赖它的检查跳过。 */
export type DesignContext = {
  root: string;
  boards: Board[];
  manifest: Manifest | undefined;
};

/**
 * error 让 design:check 失败；warning 只提示，`--strict` 时也算失败。
 * 只有离线无法补齐的产物（画布里截的 PNG）用 warning。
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

const EXPORT_PATTERNS = (name: string) => [
  new RegExp(
    String.raw`^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|class)\s+${name}\b`,
    "m",
  ),
  new RegExp(String.raw`^export\s*\{[^}]*\b${name}\b[^}]*\}`, "m"),
];

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(?:ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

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
          if (!EXPORT_PATTERNS(name).some((pattern) => pattern.test(source))) {
            problems.push(`${at}：${path} 没有导出 ${name}`);
          }
        }
      }
      if (route) {
        // 路由按字面量出现在某个 app 源码里判断存在。
        appSources ??= readdirSync(join(root, "apps"), { withFileTypes: true })
          .filter((dirent) => dirent.isDirectory())
          .flatMap((dirent) => sourceFiles(join(root, "apps", dirent.name, "src")))
          .map((file) => readFileSync(file, "utf8"));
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
  run: ({ root, boards, manifest }) => {
    const problems: string[] = [];
    for (const board of boards) {
      const path = join(root, specPath(board.name));
      if (!existsSync(path)) {
        problems.push(`缺少 ${specPath(board.name)}，${GENERATE_HINT}`);
        continue;
      }
      const spec = readFileSync(path, "utf8");
      const source = readBoardSource(root, board.file);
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

/** 画板不写字面色值；SIGO-135 之前的存量记在基线里，只许变少。 */
const noLiteralColors: DesignCheck = {
  name: "literal-colors",
  run: ({ root, boards }) => {
    const read = readLiteralBaseline(root);
    if (!read.ok) return read.problems;
    const problems: string[] = [];
    const names = new Set(boards.map((board) => board.name));
    for (const board of boards) {
      const colors = findLiteralColors(readBoardSource(root, board.file));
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

/** 截图登记文件能读；截图目录里没有 manifest 状态之外的 PNG。这些都能离线修，所以是 error。 */
const shotsRecorded: DesignCheck = {
  name: "shots-record",
  run: ({ root, boards, manifest }) => {
    if (!manifest) return [];
    const problems: string[] = [];
    const names = new Set(boards.map((board) => board.name));
    for (const board of boards) {
      const read = readShotsRecord(root, board.name);
      if (!read.ok) {
        problems.push(...read.problems);
        continue;
      }
      const expected = new Set(expectedShots(board, manifest.entries).map((shot) => shot.file));
      for (const file of pngFiles(root, board.name)) {
        if (!expected.has(file)) {
          problems.push(
            `${shotsDir(board.name)}/${file} 不对应 manifest 里的任何状态 × 主题：删掉它，或先改 manifest`,
          );
        }
      }
      for (const shot of read.record?.shots ?? []) {
        if (!expected.has(shot.file)) {
          problems.push(
            `${shotsDir(board.name)}/${SHOTS_RECORD} 登记了不应有的 ${shot.file}：运行 pnpm design:shots ${board.name}`,
          );
        }
      }
    }
    const dir = join(root, EXPORT_DIR);
    if (existsSync(dir)) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && !names.has(entry.name)) {
          problems.push(`${EXPORT_DIR}/${entry.name}/ 对应的画板不存在，删掉它`);
        }
      }
    }
    return problems;
  },
};

const sample = (files: string[]) =>
  files.slice(0, 2).join("、") + (files.length > 2 ? ` 等 ${files.length} 张` : "");

/**
 * 每张画板每组状态 × 每个主题都有登记过、且不早于当前源码的截图。PNG 只能在大佬账号下的画布里截，
 * 离线环境补不了，所以缺失和过期只报 warning（pending），`pnpm design:check --strict` 时才失败。
 */
const shotsCurrent: DesignCheck = {
  name: "shots",
  level: "warning",
  run: ({ root, boards, manifest }) => {
    if (!manifest) return [];
    const problems: string[] = [];
    for (const board of boards) {
      const read = readShotsRecord(root, board.name);
      if (!read.ok) continue;
      const expected = expectedShots(board, manifest.entries);
      const recorded = new Map((read.record?.shots ?? []).map((shot) => [shot.file, shot]));
      const present = new Set(pngFiles(root, board.name));
      const source = readBoardSource(root, board.file).hash;
      const missing: string[] = [];
      const unrecorded: string[] = [];
      const stale: string[] = [];
      for (const shot of expected) {
        const record = recorded.get(shot.file);
        if (!present.has(shot.file)) missing.push(shot.file);
        else if (!record || record.png !== pngHash(root, board.name, shot.file))
          unrecorded.push(shot.file);
        else if (record.source !== source) stale.push(shot.file);
      }
      if (missing.length > 0) {
        problems.push(
          `${board.file} 待截图 ${missing.length}/${expected.length} 张（pending）：${sample(missing)}；在画布里截图，见 ${EXPORT_DIR}/README.md`,
        );
      }
      if (unrecorded.length > 0) {
        problems.push(
          `${board.file} 有 ${unrecorded.length} 张截图没登记或换过图：${sample(unrecorded)}；运行 pnpm design:shots ${board.name}`,
        );
      }
      if (stale.length > 0) {
        problems.push(
          `${board.file} 有 ${stale.length} 张截图早于当前源码 ${source}：${sample(stale)}；在画布里重截后运行 pnpm design:shots ${board.name}`,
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
  readmeInSync,
  specsInSync,
  noLiteralColors,
  shotsRecorded,
  shotsCurrent,
];

export function checkDesign(root: string, checks: DesignCheck[] = DESIGN_CHECKS): DesignProblem[] {
  const read = readManifest(root);
  const context: DesignContext = {
    root,
    boards: readBoards(root).boards,
    manifest: read.ok ? read.manifest : undefined,
  };
  return checks.flatMap((check) =>
    check.run(context).map((message) => ({
      check: check.name,
      message,
      level: check.level ?? "error",
    })),
  );
}
