import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import { readJsonFile } from "./json-file.ts";

export const DESIGN_DIR = "docs/design";

/** 一个可切换的画板属性：`data-props` 里 editor 为 enum 或 boolean 的项。 */
export type BoardAxis = { name: string; options: string[] };

export type BoardGroup = (typeof BOARD_GROUPS)[number];

export type Board = {
  /** 画板文件名，不带 `.dc.html`。 */
  name: string;
  file: string;
  title: string;
  group: BoardGroup | undefined;
  axes: BoardAxis[];
  /** `theme` 属性的取值（如 dark / light）；画板没有 theme 属性时为空，只有一种外观。 */
  themes: string[];
  /** 画布里的画板尺寸（`canvas.json` 的 w × h）；对照实现截图时按它截。 */
  size: { width: number; height: number } | undefined;
};

/** 设计稿索引里的分组顺序；分组由 canvas.json 标题前缀决定。 */
export const BOARD_GROUPS = [
  "基础规范",
  "共享组件",
  "Desktop / Web",
  "iOS",
  "iOS 状态",
  "iPad / Android",
  "品牌",
] as const;

const GROUP_BY_PREFIX: [string, BoardGroup][] = [
  ["基础规范", "基础规范"],
  ["组件 ·", "共享组件"],
  ["Desktop ·", "Desktop / Web"],
  ["Web ·", "Desktop / Web"],
  ["iOS ·", "iOS"],
  ["状态 ·", "iOS 状态"],
  ["iPad ·", "iPad / Android"],
  ["Android ·", "iPad / Android"],
  ["品牌 ·", "品牌"],
];

/**
 * 不属于组件本身的画板属性，不进状态矩阵也不进组件 Props 对应表：深浅主题由 L1 token 和根类名保证，
 * 每个实现都同时支持两套；`$` 开头的是画布元数据（如 `$preview`）。
 */
export function isBoardMetaProp(name: string): boolean {
  return name.startsWith("$") || name === "theme";
}

const propSchema = z.union([
  z.object({ editor: z.literal("enum"), options: z.array(z.string()).min(1) }),
  z.object({ editor: z.literal("boolean") }),
  z.object({ editor: z.unknown() }),
]);
const dataPropsSchema = z.record(z.string(), z.unknown());
const canvasSchema = z.object({
  boards: z.record(
    z.string(),
    z.object({
      title: z.string(),
      w: z.number().positive().optional(),
      h: z.number().positive().optional(),
    }),
  ),
});

const ENTITIES: Record<string, string> = {
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&lt;": "<",
  "&gt;": ">",
  "&amp;": "&",
};

/** 读画板 `data-props`（画布的属性编辑器定义）；没有时返回空对象，JSON 不合法时抛错。 */
export function readDataProps(html: string): unknown {
  const match = /data-props=(?:'([^']*)'|"([^"]*)")/.exec(html);
  const raw = match?.[1] ?? match?.[2];
  if (raw === undefined) return {};
  return JSON.parse(raw.replace(/&(?:quot|#39|apos|lt|gt|amp);/g, (entity) => ENTITIES[entity]!));
}

function themesOf(props: Record<string, unknown>): string[] {
  const theme = propSchema.safeParse(props["theme"]);
  return theme.success && theme.data.editor === "enum" && "options" in theme.data
    ? theme.data.options
    : [];
}

function axesOf(props: Record<string, unknown>): BoardAxis[] {
  const axes: BoardAxis[] = [];
  for (const [name, value] of Object.entries(props)) {
    if (isBoardMetaProp(name)) continue;
    const prop = propSchema.safeParse(value);
    if (!prop.success) continue;
    if (prop.data.editor === "enum" && "options" in prop.data) {
      axes.push({ name, options: prop.data.options });
    } else if (prop.data.editor === "boolean") {
      axes.push({ name, options: ["true", "false"] });
    }
  }
  return axes;
}

export function groupOf(title: string): BoardGroup | undefined {
  return GROUP_BY_PREFIX.find(([prefix]) => title.startsWith(prefix))?.[1];
}

/** 读全部画板、标题和状态矩阵；读不懂的输入记进 problems，不抛错。 */
export function readBoards(root: string): { boards: Board[]; problems: string[] } {
  const dir = join(root, DESIGN_DIR);
  const problems: string[] = [];
  let titles: Record<string, { title: string; w?: number | undefined; h?: number | undefined }> =
    {};
  const canvas = readJsonFile(root, `${DESIGN_DIR}/canvas.json`, canvasSchema);
  if (canvas.status === "ok") titles = canvas.data.boards;
  else if (canvas.status === "missing") problems.push(`缺少 ${DESIGN_DIR}/canvas.json`);
  else problems.push(...canvas.problems);

  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".dc.html"))
    .toSorted();
  const boards = files.map((file): Board => {
    const name = file.slice(0, -".dc.html".length);
    let axes: BoardAxis[] = [];
    let themes: string[] = [];
    try {
      const props = dataPropsSchema.safeParse(readDataProps(readFileSync(join(dir, file), "utf8")));
      if (props.success) {
        axes = axesOf(props.data);
        themes = themesOf(props.data);
      } else problems.push(`${file} 的 data-props 不是对象`);
    } catch {
      problems.push(`${file} 的 data-props 不是合法 JSON`);
    }
    const title = titles[file]?.title;
    if (title === undefined) problems.push(`canvas.json 里没有 ${file} 的标题`);
    const group = title === undefined ? undefined : groupOf(title);
    if (title !== undefined && group === undefined) {
      problems.push(
        `${file} 的标题「${title}」前缀不在已知分组里（${GROUP_BY_PREFIX.map(([prefix]) => prefix).join("、")}）`,
      );
    }
    const w = titles[file]?.w;
    const h = titles[file]?.h;
    return {
      name,
      file,
      title: title ?? name,
      group,
      axes,
      themes,
      size: w !== undefined && h !== undefined ? { width: w, height: h } : undefined,
    };
  });
  return { boards, problems };
}
