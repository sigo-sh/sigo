import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { readBoards, type Board } from "./boards.ts";
import {
  GENERATED_SECTIONS,
  README_PATH,
  markers,
  readSection,
  renderSections,
} from "./generate.ts";
import { readManifest, stateValues, type Manifest } from "./manifest.ts";

/** 一项检查读到的仓库输入；manifest 校验失败时为 undefined，依赖它的检查跳过。 */
export type DesignContext = {
  root: string;
  boards: Board[];
  manifest: Manifest | undefined;
};

export type DesignProblem = { check: string; message: string };

/**
 * design:check 的一项检查。新增检查（导出物哈希、画板字面色值等）实现这个接口并追加到
 * `DESIGN_CHECKS`，CLI、单测入口 `checkDesign` 和 `pnpm check` 自动带上。
 */
export type DesignCheck = {
  name: string;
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

/** design:check 的全部检查项，按顺序执行。追加新检查项只改这里。 */
export const DESIGN_CHECKS: DesignCheck[] = [
  boardsReadable,
  manifestSchema,
  boardCoverage,
  targetsExist,
  readmeInSync,
];

export function checkDesign(root: string, checks: DesignCheck[] = DESIGN_CHECKS): DesignProblem[] {
  const read = readManifest(root);
  const context: DesignContext = {
    root,
    boards: readBoards(root).boards,
    manifest: read.ok ? read.manifest : undefined,
  };
  return checks.flatMap((check) =>
    check.run(context).map((message) => ({ check: check.name, message })),
  );
}
