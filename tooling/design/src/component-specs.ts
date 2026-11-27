import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import type { Board } from "./boards.ts";
import type { DesignCheck } from "./check.ts";
import { hasExport } from "./exports.ts";

// L2 组件规格（`<component>.spec.md`）的机检：模板字段齐全、共享组件画板都有规格、
// 规格列的状态与画板 data-props 一致、Props 对应表覆盖画板全部属性、列的 token 都在 design-tokens 生成物里。
// 模板与写法见 docs/design-system/component-spec-template.md。

/** 规格必须有的二级标题，顺序同模板。 */
export const SPEC_SECTIONS = [
  "结构",
  "变体",
  "状态",
  "Props 对应",
  "Token",
  "可访问语义",
  "禁止",
] as const;

/** 还没有代码组件的共享组件，规格先放这里；实现时移到组件旁边。 */
export const PENDING_SPEC_DIR = "docs/design-system/components";

/** design-tokens 的生成物：web theme.css 与两份画板样式表，变量名同一套。 */
const TOKEN_SHEETS = [
  "packages/design-tokens/src/theme.css",
  "docs/design/sigo-desk.css",
  "docs/design/sigo-ios.css",
];

/** 画板里不进 Props 对应表的属性：主题由 token 和根类名负责，`$` 开头是画布元数据。 */
const NON_COMPONENT_PROPS = new Set(["theme"]);

export type ComponentSpec = {
  /** 仓库相对路径。 */
  file: string;
  board: string | undefined;
  component: string | undefined;
  sections: Map<string, string>;
};

function specFiles(root: string, dir: string): string[] {
  const full = join(root, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full).flatMap((name) => {
    if (name === "node_modules" || name.startsWith(".")) return [];
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) return specFiles(root, path);
    return name.endsWith(".spec.md") ? [path] : [];
  });
}

/** 组件旁边的规格（apps/<app>/src 下）和待实现组件的规格。 */
export function findSpecs(root: string): string[] {
  const apps = existsSync(join(root, "apps"))
    ? readdirSync(join(root, "apps"), { withFileTypes: true })
        .filter((dirent) => dirent.isDirectory())
        .flatMap((dirent) => specFiles(root, join("apps", dirent.name, "src")))
    : [];
  return [...apps, ...specFiles(root, PENDING_SPEC_DIR)].toSorted();
}

/** 读 front matter（`key: value` 行）和二级标题分节。 */
export function parseSpec(file: string, markdown: string): ComponentSpec {
  const meta = new Map<string, string>();
  let body = markdown;
  const front = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  if (front) {
    for (const line of front[1]!.split("\n")) {
      const match = /^([\w-]+):\s*(.*)$/.exec(line.trim());
      if (match) meta.set(match[1]!, match[2]!.trim());
    }
    body = markdown.slice(front[0].length);
  }
  const sections = new Map<string, string>();
  const parts = body.split(/^## +(.+)$/m);
  for (let index = 1; index < parts.length; index += 2) {
    sections.set(parts[index]!.trim(), parts[index + 1] ?? "");
  }
  return {
    file,
    board: meta.get("board") || undefined,
    component: meta.get("component") || undefined,
    sections,
  };
}

/** 列表项 `- \`name\`：…` 的 name 与冒号后的文字。 */
function listItems(section: string): { name: string; rest: string }[] {
  return [...section.matchAll(/^\s*[-*]\s+`([^`]+)`\s*[:：]?\s*(.*)$/gm)].map((match) => ({
    name: match[1]!,
    rest: match[2]!,
  }));
}

/** 表格第一列里反引号包着的名字（跳过表头和分隔行）。 */
function tableFirstColumn(section: string): string[] {
  return section
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|"))
    .flatMap((line) => {
      const cell = line.split("|")[1]?.trim() ?? "";
      const match = /^`([^`]+)`$/.exec(cell);
      return match ? [match[1]!] : [];
    });
}

function readTokens(root: string): Set<string> | undefined {
  const sheets = TOKEN_SHEETS.map((path) => join(root, path)).filter((path) => existsSync(path));
  if (sheets.length === 0) return undefined;
  const names = new Set<string>();
  for (const sheet of sheets) {
    for (const match of readFileSync(sheet, "utf8").matchAll(/--([a-z0-9-]+)\s*:/g)) {
      names.add(match[1]!);
    }
  }
  return names;
}

/** spec 里写的 token 名对应 CSS 变量 `--name`，颜色在 theme.css 里另有 `--color-name`。 */
function tokenExists(tokens: Set<string>, name: string): boolean {
  return tokens.has(name) || tokens.has(`color-${name}`);
}

function boardProps(root: string, board: Board): string[] {
  const html = readFileSync(join(root, "docs/design", board.file), "utf8");
  const match = /data-props=(?:'([^']*)'|"([^"]*)")/.exec(html);
  const raw = match?.[1] ?? match?.[2]?.replaceAll("&quot;", '"');
  if (raw === undefined) return [];
  try {
    const props: unknown = JSON.parse(raw);
    if (typeof props !== "object" || props === null) return [];
    return Object.keys(props).filter(
      (name) => !name.startsWith("$") && !NON_COMPONENT_PROPS.has(name),
    );
  } catch {
    return [];
  }
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item));
}

function checkSpec(
  root: string,
  spec: ComponentSpec,
  boards: Map<string, Board>,
  tokens: Set<string> | undefined,
): string[] {
  const problems: string[] = [];
  const at = spec.file;
  for (const section of SPEC_SECTIONS) {
    if (!spec.sections.has(section)) problems.push(`${at}：缺少「## ${section}」`);
  }

  if (spec.component) {
    const [path = "", name = ""] = spec.component.split("#");
    const file = join(root, path);
    if (!name) problems.push(`${at}：component 写成 <仓库相对路径>#<导出名>`);
    else if (!existsSync(file)) problems.push(`${at}：组件文件 ${path} 不存在`);
    else if (!hasExport(readFileSync(file, "utf8"), name))
      problems.push(`${at}：${path} 没有导出 ${name}`);
  } else if (!spec.file.startsWith(`${PENDING_SPEC_DIR}/`)) {
    problems.push(`${at}：组件旁边的规格要写 component: <仓库相对路径>#<导出名>`);
  }

  const tokenSection = spec.sections.get("Token");
  if (tokenSection !== undefined && tokens) {
    const listed = listItems(tokenSection);
    if (listed.length === 0) problems.push(`${at}：「## Token」没有列出任何 token`);
    for (const { name } of listed) {
      if (!tokenExists(tokens, name)) problems.push(`${at}：token ${name} 不在 design-tokens 里`);
    }
  }

  if (!spec.board) return problems;
  const board = boards.get(spec.board);
  if (!board) {
    problems.push(`${at}：画板 ${spec.board}.dc.html 不存在`);
    return problems;
  }

  const stateSection = spec.sections.get("状态");
  if (stateSection !== undefined) {
    const listed = new Map(
      listItems(stateSection).map(({ name, rest }) => [
        name,
        rest
          .split(/\s+\/\s+/)
          .map((value) => value.replace(/[`（(].*$/, "").trim())
          .filter(Boolean),
      ]),
    );
    for (const axis of board.axes) {
      const values = listed.get(axis.name);
      if (!values) {
        problems.push(`${at}：「## 状态」缺少画板状态 ${axis.name}（${axis.options.join(" / ")}）`);
      } else if (!sameSet(values, axis.options)) {
        problems.push(
          `${at}：状态 ${axis.name} 写的是 ${values.join(" / ")}，画板是 ${axis.options.join(" / ")}`,
        );
      }
    }
    const axes = new Set(board.axes.map((axis) => axis.name));
    for (const name of listed.keys()) {
      if (!axes.has(name)) problems.push(`${at}：状态 ${name} 不是画板 ${board.file} 的状态属性`);
    }
  }

  const propSection = spec.sections.get("Props 对应");
  if (propSection !== undefined) {
    const listed = new Set(tableFirstColumn(propSection));
    const props = boardProps(root, board);
    for (const prop of props) {
      if (!listed.has(prop)) problems.push(`${at}：「## Props 对应」缺少画板属性 ${prop}`);
    }
    for (const prop of listed) {
      if (!props.includes(prop)) problems.push(`${at}：Props 对应里的 ${prop} 不是画板属性`);
    }
  }
  return problems;
}

/** 组件规格检查：追加在 DESIGN_CHECKS 里。 */
export const componentSpecs: DesignCheck = {
  name: "component-specs",
  run: ({ root, boards }) => {
    const specs = findSpecs(root).map((file) =>
      parseSpec(relative(root, join(root, file)), readFileSync(join(root, file), "utf8")),
    );
    const byName = new Map(boards.map((board) => [board.name, board]));
    const tokens = readTokens(root);
    const problems = specs.flatMap((spec) => checkSpec(root, spec, byName, tokens));
    const covered = new Set(specs.map((spec) => spec.board));
    for (const board of boards) {
      if (board.group === "共享组件" && !covered.has(board.name)) {
        problems.push(
          `共享组件画板 ${board.file} 没有组件规格（*.spec.md 里写 board: ${board.name}）`,
        );
      }
    }
    return problems;
  },
};
