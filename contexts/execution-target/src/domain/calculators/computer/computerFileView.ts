import type { UIMessage } from "ai";

import { unwrapUntrustedContent } from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel/server";

import { COMPUTER_EXPORT_ARTIFACT_TOOL } from "../../tools/computer/computerArtifact";
import { COMPUTER_EXEC_TOOL } from "../../tools/computer/computerExec";
import {
  COMPUTER_EDIT_FILE_TOOL,
  COMPUTER_READ_FILE_TOOL,
  COMPUTER_WRITE_FILE_TOOL,
} from "../../tools/computer/computerFiles";
import { COMPUTER_EXECUTION_TARGET, type ExecutionTarget } from "../../tools/executionTarget";
import { computerExecsOf, type ComputerExecView } from "./computerExecView";

// 线程里文件工具的读模型（SIGLA-2200，规格 `docs/bot/computer.md` §9.1；视觉照 Sigla Design `web-bot-computer-cards`）：
// - `read_file`：一行「Read + 路径 + 行范围」，不展示内容（内容在模型上下文里，线程只给路径与范围）；
// - `write_file` / `edit_file`：路径 + diff，diff 来自**结构化入参**（ADR-0257 §1），不看工具回执；新建文件只出前 8 行，余下折叠。
// 企图的入参在模型流式阶段就有，所以运行中就能画出卡；失败（`path_not_found` / `edit_conflict` / …）不出卡，由正文说明。

const READ_PART = `tool-${COMPUTER_READ_FILE_TOOL}`;
const WRITE_PART = `tool-${COMPUTER_WRITE_FILE_TOOL}`;
const EDIT_PART = `tool-${COMPUTER_EDIT_FILE_TOOL}`;
const COMPUTER_PART_TYPES: ReadonlySet<string> = new Set([
  `tool-${COMPUTER_EXEC_TOOL}`,
  READ_PART,
  WRITE_PART,
  EDIT_PART,
  `tool-${COMPUTER_EXPORT_ARTIFACT_TOOL}`,
]);

/** 新建文件展开时最多显示的行数（设计稿：余下折叠成一行）。 */
export const COMPUTER_WRITE_DIFF_PREVIEW_LINES = 8;
/** 编辑 diff 最多渲染的行数（超大替换的保护；设计稿只给了小样例）。 */
export const COMPUTER_EDIT_DIFF_MAX_LINES = 200;

/** 一行 diff：`+` 新增 / `-` 删除 / 空 = 未变的上下文行。 */
export interface ComputerFileDiffRow {
  readonly sign: "+" | "-" | " ";
  readonly text: string;
}

export type ComputerFileView =
  | {
      readonly toolCallId: string;
      readonly tool: "read";
      readonly status: "running" | "done";
      /** 路径（绝对，或模型给的相对路径）；已去掉 nonce 包装。 */
      readonly path: string;
      /** 读到的行范围；二进制 / 运行中 / 失败 → null。 */
      readonly firstLine: number | null;
      readonly lastLine: number | null;
      /** 执行端（ADR-0261 §8）：云电脑卡恒为 `computer`；桌面节点卡后续复用同一渲染位。 */
      readonly executionTarget: ExecutionTarget;
    }
  | {
      readonly toolCallId: string;
      readonly tool: "write" | "edit";
      readonly status: "running" | "done";
      readonly path: string;
      /** `Created`（新建）/ `Updated`（覆盖写）/ `Edited`（精确替换）：文案由壳翻。 */
      readonly verb: "created" | "updated" | "edited";
      readonly adds: number;
      readonly dels: number;
      readonly rows: readonly ComputerFileDiffRow[];
      /** 展开区折叠掉的行数（0 = 全显示）。 */
      readonly more: number;
      /** 执行端（ADR-0261 §8）：云电脑卡恒为 `computer`；桌面节点卡后续复用同一渲染位。 */
      readonly executionTarget: ExecutionTarget;
    };

/** 按行切（末行无换行也算一行；空文本 = 0 行），与读文件的行号口径一致。 */
export function splitFileLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/**
 * `edit_file` 的展示 diff：共同的头部 / 尾部行作上下文，中间旧行标 `-`、新行标 `+`。不做逐行 LCS——精确替换的中间段本来就是
 * 「旧整段 → 新整段」，模型也是按整段给的。
 */
export function editDiffRows(oldText: string, newText: string): ComputerFileDiffRow[] {
  const before = splitFileLines(oldText);
  const after = splitFileLines(newText);
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const rows: ComputerFileDiffRow[] = [];
  for (const line of before.slice(0, prefix)) rows.push({ sign: " ", text: line });
  for (const line of before.slice(prefix, before.length - suffix))
    rows.push({ sign: "-", text: line });
  for (const line of after.slice(prefix, after.length - suffix))
    rows.push({ sign: "+", text: line });
  for (const line of before.slice(before.length - suffix)) rows.push({ sign: " ", text: line });
  return rows;
}

function countSign(
  rows: readonly ComputerFileDiffRow[],
  sign: ComputerFileDiffRow["sign"],
): number {
  return rows.reduce((count, row) => (row.sign === sign ? count + 1 : count), 0);
}

function pathOf(input: Record<string, unknown>, output: Record<string, unknown> | null): string {
  const fromOutput = output === null ? undefined : output["path"];
  if (typeof fromOutput === "string") return unwrapUntrustedContent(fromOutput);
  const fromInput = input["path"];
  return typeof fromInput === "string" ? fromInput : "";
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function readView(toolCallId: string, part: Record<string, unknown>): ComputerFileView | null {
  const input = isRecord(part["input"]) ? part["input"] : {};
  const state = part["state"];
  const output = isRecord(part["output"]) ? part["output"] : null;
  const path = pathOf(input, output);
  if (state === "input-streaming" || state === "input-available") {
    return {
      toolCallId,
      tool: "read",
      status: "running",
      path,
      firstLine: null,
      lastLine: null,
      executionTarget: COMPUTER_EXECUTION_TARGET,
    };
  }
  if (state !== "output-available" || output === null || output["error"] !== undefined) return null;
  // 二进制只回元数据（`binary: true`、`sizeBytes`、`mime`）：没有行范围可显示。
  if (output["binary"] === true) {
    return {
      toolCallId,
      tool: "read",
      status: "done",
      path,
      firstLine: null,
      lastLine: null,
      executionTarget: COMPUTER_EXECUTION_TARGET,
    };
  }
  const offset = isCount(output["offset"]) ? output["offset"] : 1;
  const totalLines = isCount(output["totalLines"]) ? output["totalLines"] : 0;
  const truncated = isRecord(output["truncated"]) ? output["truncated"] : null;
  const nextOffset = isCount(output["nextOffset"]) ? output["nextOffset"] : null;
  const shown =
    truncated !== null && isCount(truncated["shownLines"]) ? truncated["shownLines"] : null;
  let lastLine: number;
  if (nextOffset !== null) lastLine = Math.max(offset, nextOffset - 1);
  else if (shown !== null) lastLine = offset + shown - 1;
  else lastLine = totalLines;
  if (totalLines === 0)
    return {
      toolCallId,
      tool: "read",
      status: "done",
      path,
      firstLine: null,
      lastLine: null,
      executionTarget: COMPUTER_EXECUTION_TARGET,
    };
  return {
    toolCallId,
    tool: "read",
    status: "done",
    path,
    firstLine: offset,
    lastLine: Math.max(offset, Math.min(lastLine, totalLines)),
    executionTarget: COMPUTER_EXECUTION_TARGET,
  };
}

function writeView(toolCallId: string, part: Record<string, unknown>): ComputerFileView | null {
  const input = isRecord(part["input"]) ? part["input"] : {};
  const state = part["state"];
  const output = isRecord(part["output"]) ? part["output"] : null;
  if (state !== "input-streaming" && state !== "input-available" && state !== "output-available") {
    return null;
  }
  if (state === "output-available" && (output === null || output["error"] !== undefined))
    return null;
  const status = state === "output-available" ? "done" : "running";
  const path = pathOf(input, output);
  const content = typeof input["content"] === "string" ? input["content"] : "";
  const lines = splitFileLines(content);
  const shown = lines.slice(0, COMPUTER_WRITE_DIFF_PREVIEW_LINES);
  return {
    toolCallId,
    tool: "write",
    status,
    path,
    // 回执带 `overwritten: true` 才是覆盖写；运行中（还没有回执）先按新建显示。
    verb: output?.["overwritten"] === true ? "updated" : "created",
    executionTarget: COMPUTER_EXECUTION_TARGET,
    adds: lines.length,
    dels: 0,
    rows: shown.map((text) => ({ sign: "+", text })),
    more: Math.max(0, lines.length - shown.length),
  };
}

function editView(toolCallId: string, part: Record<string, unknown>): ComputerFileView | null {
  const input = isRecord(part["input"]) ? part["input"] : {};
  const state = part["state"];
  const output = isRecord(part["output"]) ? part["output"] : null;
  if (state !== "input-streaming" && state !== "input-available" && state !== "output-available") {
    return null;
  }
  if (state === "output-available" && (output === null || output["error"] !== undefined))
    return null;
  const status = state === "output-available" ? "done" : "running";
  const path = pathOf(input, output);
  const oldText = typeof input["oldText"] === "string" ? input["oldText"] : "";
  const newText = typeof input["newText"] === "string" ? input["newText"] : "";
  const all = editDiffRows(oldText, newText);
  const rows = all.slice(0, COMPUTER_EDIT_DIFF_MAX_LINES);
  return {
    toolCallId,
    tool: "edit",
    status,
    path,
    verb: "edited",
    adds: countSign(all, "+"),
    dels: countSign(all, "-"),
    rows,
    more: Math.max(0, all.length - rows.length),
    executionTarget: COMPUTER_EXECUTION_TARGET,
  };
}

/** 一条 bot 消息里的文件卡（按调用顺序）。 */
export function computerFilesOf(message: UIMessage): ComputerFileView[] {
  const views: ComputerFileView[] = [];
  for (const raw of message.parts) {
    const part = raw as unknown as Record<string, unknown>;
    const toolCallId = part["toolCallId"];
    if (typeof toolCallId !== "string") continue;
    const view =
      raw.type === READ_PART
        ? readView(toolCallId, part)
        : raw.type === WRITE_PART
          ? writeView(toolCallId, part)
          : raw.type === EDIT_PART
            ? editView(toolCallId, part)
            : null;
    if (view !== null) views.push(view);
  }
  return views;
}

/** 一条消息里的云电脑卡（终端 + 文件），按 tool part 在消息里的顺序混排。 */
export type ComputerThreadCard =
  | { readonly kind: "exec"; readonly view: ComputerExecView }
  | { readonly kind: "file"; readonly view: ComputerFileView };

export function computerCardsOf(message: UIMessage): ComputerThreadCard[] {
  const execs = new Map(computerExecsOf(message).map((view) => [view.toolCallId, view]));
  const files = new Map(computerFilesOf(message).map((view) => [view.toolCallId, view]));
  const cards: ComputerThreadCard[] = [];
  for (const raw of message.parts) {
    const part = raw as unknown as Record<string, unknown>;
    const toolCallId = part["toolCallId"];
    if (typeof toolCallId !== "string") continue;
    const exec = execs.get(toolCallId);
    if (exec !== undefined) {
      cards.push({ kind: "exec", view: exec });
      continue;
    }
    const file = files.get(toolCallId);
    if (file !== undefined) cards.push({ kind: "file", view: file });
  }
  return cards;
}

/** 线程里有没有用过云电脑（任一 `computer__*` 调用）：用过才在末尾显示「云电脑已待机」状态行。 */
export function threadUsesComputer(messages: readonly UIMessage[]): boolean {
  return messages.some((message) =>
    message.parts.some((part) => COMPUTER_PART_TYPES.has(part.type)),
  );
}
