import type { UIMessage } from "ai";

import { unwrapUntrustedContent } from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel/server";

import {
  COMPUTER_EXEC_DEFAULT_TIMEOUT_SEC,
  COMPUTER_EXEC_TOOL,
} from "../../tools/computer/computerExec";
import { COMPUTER_EXECUTION_TARGET, type ExecutionTarget } from "../../tools/executionTarget";
import { COMPUTER_REBUILD_REASONS, type ComputerRebuildReason } from "./computerStandby";

// 线程里 `computer__exec` 的终端卡读模型（SIGLA-2196 / 2197，规格 `docs/bot/computer.md` §9.1）：按 tool part 推出状态，壳只做格式化。
// 结构化入参（命令 / 超时）+ 结果（退出码 / 耗时 / 截断后的输出）；输出去掉 nonce 包装标记再给人看（包装只为模型）。
// 实时尾部输出走线程 WS 的旁路帧（不进这里）；Stop（SIGLA-2205）不在本片。
// 待机与恢复（SIGLA-2199）：结果带 `environment.rebuilt` → `environmentRebuilt`（卡前一行；`reason` 决定说「文件仍在」还是
// 「文件已清」——后者是所有者重置，SIGLA-2206）；`computer_interrupted` → `interrupted`（意外停机说明：已回到上次待机的现场）。

const PART_TYPE = `tool-${COMPUTER_EXEC_TOOL}`;
/** 出错行（Traceback / Error）：卡上标红。 */
const ERROR_LINE = /Error|Traceback/;

export interface ComputerExecTruncation {
  readonly shownChars: number;
  readonly totalChars: number;
  /** 展示口径（SIGLA-2197，设计稿按行）：旧数据没有这两个字段 → null，退回按字符显示。 */
  readonly shownLines: number | null;
  readonly totalLines: number | null;
}

/** 一行输出；`error` = 出错行（Traceback / Error），卡上标红。 */
export interface ComputerOutputLine {
  readonly text: string;
  readonly error: boolean;
}

/** 结束了、有输出可看的两态共用的字段。 */
interface ComputerExecOutputFields {
  readonly lines: readonly ComputerOutputLine[];
  readonly truncated: ComputerExecTruncation | null;
  /** 没点过时是否展开：出错（非零退出码）/ 超时默认展开带出错尾部，成功默认折叠。 */
  readonly defaultOpen: boolean;
}

export type ComputerExecView = (
  | { readonly toolCallId: string; readonly command: string; readonly status: "running" }
  | ({
      readonly toolCallId: string;
      readonly command: string;
      readonly status: "exited";
      readonly exitCode: number;
      /** 非零退出码（正常结果，但卡上按失败显示）。 */
      readonly failed: boolean;
      readonly durationMs: number;
    } & ComputerExecOutputFields)
  | ({
      readonly toolCallId: string;
      readonly command: string;
      readonly status: "timeout";
      readonly timeoutSec: number;
    } & ComputerExecOutputFields)
  /** 对外错误「Computer unavailable」（熔断 / 容量 / 封禁 / 起机失败合并；`busy` = 并发已满，标「稍后重试」）。 */
  | {
      readonly toolCallId: string;
      readonly command: string;
      readonly status: "unavailable";
      readonly busy: boolean;
    }
  /** 平台意外停了实例（`computer_interrupted`）：已回到上次待机的现场，之后的改动没保存。 */
  | { readonly toolCallId: string; readonly command: string; readonly status: "interrupted" }
  /** 没跑成的其它情况（入参不合法 / 内部错误 / 调用被拒）：卡上只说没跑。 */
  | { readonly toolCallId: string; readonly command: string; readonly status: "failed" }
) & {
  /**
   * 这次调用唤醒时环境重建了（`environment.reason`）：`snapshot_expired` / `image_changed` = 文件已从 R2 备份恢复、包要重装；
   * `reset` = 所有者重置了云电脑，文件已清空（SIGLA-2206）。null = 没重建。
   */
  readonly environmentRebuilt: ComputerRebuildReason | null;
  /** 执行端（ADR-0261 §8）：云电脑卡恒为 `computer`；桌面节点卡后续复用同一渲染位。 */
  readonly executionTarget: ExecutionTarget;
  /**
   * 这条命令经 `sigla connectors` 读过的连接（ADR-0300 §2「留痕」）：卡上一行汇总，所有者能看到命令读了哪些连接。按 (connector, 连接)
   * 合并（一条命令调同一连接的多个 tool 只算一项）；没用过代理为空，坏形状的项丢弃（只是展示）。
   */
  readonly connectorReads: readonly ComputerConnectorRead[];
};

/** 终端卡汇总行的一项（「读了 Notion · work 12 次」）。 */
export interface ComputerConnectorRead {
  /** connector id（由 tool 名前缀推出，`notion__search_pages` → `notion`）。 */
  readonly connector: string;
  /** connector 显示名（专有名词，不进 i18n）；结果没带就用 connector id。 */
  readonly title: string;
  /** 连接别名；单连接时也带（壳决定显不显示）。 */
  readonly connection: string;
  readonly count: number;
  readonly errors: number;
}

function connectorReadsOf(value: unknown): ComputerConnectorRead[] {
  if (!Array.isArray(value)) return [];
  const reads: ComputerConnectorRead[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      typeof item["tool"] !== "string" ||
      typeof item["connection"] !== "string" ||
      !isCount(item["count"]) ||
      !isCount(item["errors"])
    ) {
      continue;
    }
    const tool = item["tool"];
    const separator = tool.indexOf("__");
    const connector = separator > 0 ? tool.slice(0, separator) : tool;
    const connection = item["connection"];
    const at = reads.findIndex(
      (read) => read.connector === connector && read.connection === connection,
    );
    const existing = reads[at];
    if (existing !== undefined) {
      reads[at] = {
        ...existing,
        count: existing.count + item["count"],
        errors: existing.errors + item["errors"],
      };
      continue;
    }
    const title = item["title"];
    reads.push({
      connector,
      title: typeof title === "string" && title !== "" ? title : connector,
      connection,
      count: item["count"],
      errors: item["errors"],
    });
  }
  return reads;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** 去掉 nonce 包装（包装只为模型）→ 按行切，标出错行；全空 = 没有行。 */
function outputLines(value: unknown): ComputerOutputLine[] {
  return commandOutputLines(typeof value === "string" ? unwrapUntrustedContent(value) : "");
}

/** 已去包装的命令输出 → 按行切，标出错行；全空 = 没有行（桌面节点终端卡复用，SIGLA-2255）。 */
export function commandOutputLines(text: string): ComputerOutputLine[] {
  if (text.trim() === "") return [];
  return text
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => ({ text: line, error: ERROR_LINE.test(line) }));
}

function truncationOf(value: unknown): ComputerExecTruncation | null {
  if (!isRecord(value) || !isCount(value["shownChars"]) || !isCount(value["totalChars"])) {
    return null;
  }
  return {
    shownChars: value["shownChars"],
    totalChars: value["totalChars"],
    shownLines: isCount(value["shownLines"]) ? value["shownLines"] : null,
    totalLines: isCount(value["totalLines"]) ? value["totalLines"] : null,
  };
}

/**
 * 唤醒时的环境重建原因（`environment.reason`）：`reset` 是所有者重置、文件已清；其余两种文件已从备份恢复。
 * 旧数据只有 `rebuilt: true` 没带 reason → 按 `snapshot_expired` 读（「文件仍在」那一档的保守口径）。
 */
function rebuildReasonOf(
  environment: Record<string, unknown> | null,
): ComputerRebuildReason | null {
  if (environment?.["rebuilt"] !== true) return null;
  const reason = environment["reason"];
  return COMPUTER_REBUILD_REASONS.find((known) => known === reason) ?? "snapshot_expired";
}

function viewOf(part: Record<string, unknown>): ComputerExecView | null {
  const toolCallId = part["toolCallId"];
  if (typeof toolCallId !== "string") return null;
  const input = isRecord(part["input"]) ? part["input"] : {};
  const command = typeof input["command"] === "string" ? input["command"] : "";
  const state = part["state"];
  const output = isRecord(part["output"]) ? part["output"] : null;
  const environment =
    output !== null && isRecord(output["environment"]) ? output["environment"] : null;
  const base = {
    toolCallId,
    command,
    environmentRebuilt: rebuildReasonOf(environment),
    executionTarget: COMPUTER_EXECUTION_TARGET,
    connectorReads: connectorReadsOf(output?.["connectorCalls"]),
  };
  if (state === "input-streaming" || state === "input-available") {
    return { ...base, status: "running" };
  }
  if (state !== "output-available" || output === null) return { ...base, status: "failed" };
  const error = output["error"];
  if (error === "computer_interrupted") return { ...base, status: "interrupted" };
  if (error === "computer_unavailable" || error === "computer_busy") {
    return { ...base, status: "unavailable", busy: error === "computer_busy" };
  }
  if (error === "command_timeout") {
    const timeoutSec = isCount(input["timeoutSec"])
      ? input["timeoutSec"]
      : COMPUTER_EXEC_DEFAULT_TIMEOUT_SEC;
    return {
      ...base,
      status: "timeout",
      timeoutSec,
      lines: outputLines(output["output"]),
      truncated: truncationOf(output["truncated"]),
      defaultOpen: true,
    };
  }
  const exitCode = output["exitCode"];
  if (error === undefined && typeof exitCode === "number" && Number.isInteger(exitCode)) {
    return {
      ...base,
      status: "exited",
      exitCode,
      failed: exitCode !== 0,
      durationMs: isCount(output["durationMs"]) ? output["durationMs"] : 0,
      lines: outputLines(output["output"]),
      truncated: truncationOf(output["truncated"]),
      defaultOpen: exitCode !== 0,
    };
  }
  return { ...base, status: "failed" };
}

/** 一条 bot 消息里的终端卡（按调用顺序）。 */
export function computerExecsOf(message: UIMessage): ComputerExecView[] {
  const views: ComputerExecView[] = [];
  for (const part of message.parts) {
    if (part.type !== PART_TYPE || !isRecord(part)) continue;
    const view = viewOf(part);
    if (view !== null) views.push(view);
  }
  return views;
}
