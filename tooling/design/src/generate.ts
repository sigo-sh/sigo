import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import { readBoardSource } from "./board-source.ts";
import { BOARD_GROUPS, DESIGN_DIR, readBoards, type Board } from "./boards.ts";
import {
  MANIFEST_PATH,
  readManifest,
  stateValues,
  type BoardEntry,
  type Manifest,
  type Platform,
  type Status,
} from "./manifest.ts";
import { EXPORT_DIR, specPath } from "./shots.ts";
import { renderBoardSpec } from "./spec.ts";

export const README_PATH = `${DESIGN_DIR}/README.md`;

/** README 里由 manifest 生成的区块；标记之间的内容不手改。 */
export const GENERATED_SECTIONS = ["boards", "deviations"] as const;
export type GeneratedSection = (typeof GENERATED_SECTIONS)[number];

const NOTICE = `<!-- 生成产物，勿手改：改 ${MANIFEST_PATH} 后运行 pnpm design:generate -->`;

const PLATFORM_LABEL: Record<Platform, string> = {
  desktop: "Desktop",
  web: "Web",
  ios: "iOS",
  ipad: "iPad",
  android: "Android",
};

const STATUS_LABEL: Record<Status, string> = {
  implemented: "已实现",
  partial: "部分",
  "not-started": "未开始",
};

export const markers = (section: GeneratedSection) => ({
  start: `<!-- design:${section}:start -->`,
  end: `<!-- design:${section}:end -->`,
});

function boardLink(board: Board) {
  return `[${board.title}](./${board.file})`;
}

function stateLabel(state: Record<string, string>): string {
  const pairs = Object.entries(state).map(
    ([axis, value]) => `${axis}=${stateValues(value).join(" / ")}`,
  );
  return pairs.length > 0 ? pairs.join("，") : "—";
}

function targetLabel(entry: BoardEntry): string {
  const parts: string[] = [];
  if (entry.target.component) {
    const [path = "", name = ""] = entry.target.component.split("#");
    parts.push(`[${name}](${relative(DESIGN_DIR, path)})`);
  }
  if (entry.target.route) parts.push(`路由 \`${entry.target.route}\``);
  if (entry.fixture) parts.push(`fixture \`${entry.fixture}\``);
  return parts.length > 0 ? parts.join("，") : "—";
}

function entriesByBoard(manifest: Manifest): Map<string, BoardEntry[]> {
  const byBoard = new Map<string, BoardEntry[]>();
  for (const entry of manifest.entries) {
    byBoard.set(entry.board, [...(byBoard.get(entry.board) ?? []), entry]);
  }
  return byBoard;
}

function renderBoards(boards: Board[], manifest: Manifest): string {
  const byName = new Map(boards.map((board) => [board.name, board]));
  const byBoard = entriesByBoard(manifest);
  const count = (status: Status) =>
    manifest.entries.filter((entry) => entry.status === status).length;
  const coverage = (Object.keys(STATUS_LABEL) as Status[])
    .map((status) => `${STATUS_LABEL[status]} ${count(status)}`)
    .join("、");
  const blocks: string[] = [
    "状态列是画板 `data-props` 里除 `theme` 以外的可切换属性；`a / b` 表示这条记录对几个取值都成立。",
    `覆盖率：${byBoard.size} 张画板、${manifest.entries.length} 条记录，${coverage}。`,
  ];
  for (const group of BOARD_GROUPS) {
    const rows: string[] = [];
    for (const [name, entries] of byBoard) {
      const board = byName.get(name);
      if (board?.group !== group) continue;
      entries.forEach((entry, index) => {
        const deviations = entry.deviations.length > 0 ? ` · 偏差 ${entry.deviations.length}` : "";
        rows.push(
          `| ${index === 0 ? boardLink(board) : ""} | ${stateLabel(entry.state)} | ${PLATFORM_LABEL[entry.platform]} | ${targetLabel(entry)} | ${STATUS_LABEL[entry.status]}${deviations} |`,
        );
      });
    }
    if (rows.length === 0) continue;
    blocks.push(
      `### ${group}`,
      ["| 画板 | 状态 | 平台 | 落点 | 实现 |", "| --- | --- | --- | --- | --- |", ...rows].join(
        "\n",
      ),
    );
  }
  return blocks.join("\n\n");
}

function renderDeviations(boards: Board[], manifest: Manifest): string {
  const byName = new Map(boards.map((board) => [board.name, board]));
  const blocks: string[] = [
    "偏差只记在 manifest 一处，每条带票号；同一条偏差适用于多个平台或状态时合并成一行。",
  ];
  for (const [name, entries] of entriesByBoard(manifest)) {
    // 同一条偏差（what + why + ticket 相同）合并，括号里列出适用范围。
    const merged = new Map<string, { line: string; ticket: string; scopes: string[] }>();
    for (const entry of entries) {
      const scope =
        Object.keys(entry.state).length > 0
          ? `${PLATFORM_LABEL[entry.platform]} ${stateLabel(entry.state)}`
          : PLATFORM_LABEL[entry.platform];
      for (const deviation of entry.deviations) {
        const key = `${deviation.what}\0${deviation.why}\0${deviation.ticket}`;
        const item = merged.get(key) ?? {
          line: `${deviation.what}。理由：${deviation.why}`,
          ticket: deviation.ticket,
          scopes: [],
        };
        if (!item.scopes.includes(scope)) item.scopes.push(scope);
        merged.set(key, item);
      }
    }
    if (merged.size === 0) continue;
    const board = byName.get(name);
    const lines = [...merged.values()].map(
      (item) => `- ${item.line}（${item.ticket} · ${item.scopes.join("、")}）`,
    );
    blocks.push(`### ${board ? board.title : name}（${name}）`, lines.join("\n"));
  }
  return blocks.join("\n\n");
}

export function renderSections(
  boards: Board[],
  manifest: Manifest,
): Record<GeneratedSection, string> {
  return { boards: renderBoards(boards, manifest), deviations: renderDeviations(boards, manifest) };
}

/** 取出 README 里某个生成区块的正文；缺标记时返回 undefined。 */
export function readSection(readme: string, section: GeneratedSection): string | undefined {
  const { start, end } = markers(section);
  const from = readme.indexOf(start);
  const to = readme.indexOf(end);
  if (from === -1 || to === -1 || to < from) return undefined;
  return readme.slice(from + start.length, to);
}

function replaceSection(readme: string, section: GeneratedSection, body: string): string {
  const { start, end } = markers(section);
  const current = readSection(readme, section);
  if (current === undefined) {
    throw new Error(`${README_PATH} 缺少生成区块标记 ${start} … ${end}`);
  }
  return readme.replace(`${start}${current}${end}`, `${start}\n${NOTICE}\n\n${body}\n\n${end}`);
}

/** 为每张画板重写 `<Board>.spec.md`，删掉已没有画板的旧规格。 */
export function exportSpecs(root: string, boards: Board[], manifest: Manifest): void {
  mkdirSync(join(root, EXPORT_DIR), { recursive: true });
  for (const board of boards) {
    const spec = renderBoardSpec(board, readBoardSource(root, board.file), manifest.entries);
    writeFileSync(join(root, specPath(board.name)), spec);
  }
  const names = new Set(boards.map((board) => board.name));
  for (const file of readdirSync(join(root, EXPORT_DIR))) {
    if (file.endsWith(".spec.md") && !names.has(file.slice(0, -".spec.md".length))) {
      rmSync(join(root, EXPORT_DIR, file));
    }
  }
}

/**
 * 从 manifest 重写 README 的生成区块，并从画板源码重新导出全部 spec.md。`format` 指向 oxfmt 可执行文件时顺带格式化，
 * 让表格对齐与 `pnpm format:check` 一致（检查时比较的是去掉对齐空白后的内容）。
 */
export function generateDesign(root: string, { format }: { format?: string } = {}): void {
  const read = readManifest(root);
  if (!read.ok) throw new Error(read.problems.join("\n"));
  const { boards } = readBoards(root);
  const sections = renderSections(boards, read.manifest);
  const path = join(root, README_PATH);
  let readme = readFileSync(path, "utf8");
  for (const section of GENERATED_SECTIONS) {
    readme = replaceSection(readme, section, sections[section]);
  }
  writeFileSync(path, readme);
  exportSpecs(root, boards, read.manifest);
  if (format && existsSync(format)) {
    const result = spawnSync(format, [path], { cwd: root, stdio: "inherit" });
    if (result.status !== 0) throw new Error(`oxfmt 格式化 ${README_PATH} 失败`);
  }
}
