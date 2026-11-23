import type { UIMessage } from "ai";

import { unwrapUntrustedContent } from "@sigla/agent-tooling";
import { isRecord } from "@sigla/shared-kernel/server";

import {
  DESKTOP_CONFIRMATION_SIDES,
  DESKTOP_CONFIRMATION_STATES,
  type DesktopBackgroundCard,
  type DesktopBrowserCard,
  type DesktopCommandCard,
  type DesktopConfirmationCard,
  type DesktopConfirmationSide,
  type DesktopConfirmationState,
  type DesktopFileCard,
} from "../../tools/desktop/desktopCards";
import {
  DESKTOP_CARD_ERROR_CODES,
  DESKTOP_CONFIRMATION_ERROR_CODES,
  type DesktopErrorCode,
} from "../../tools/desktop/desktopErrors";
import { DESKTOP_TOOL_NAMES } from "../../tools/desktop/desktopToolPack";

// 桌面节点卡的线程读模型（SIGLA-2246，规格 `docs/bot/desktop-node.md` §4.3 / §7 / §10.6）：
// - 网页卡 / 文件卡 / 确认状态卡来自 tool part 的 `output.cards`（终态随线程快照，断线重连也在）；
// - 等待确认时 tool part 还没有 output，状态从 DO 的 `sigla_desktop_confirmation` 展示帧补（`live`），只给人看、不进模型；
// - 出卡类错误码（`desktop_offline` / `blocked_finance_site` / …）按码出一张固定文案卡，卡上只有导航动作。
//
// 三端共用这一份读模型（web / mobile / 交易页侧栏），壳只格式化。

/** 桌面节点的 tool part（`desktop__*`）：卡都从这些 part 上读。 */
const DESKTOP_PARTS: ReadonlySet<string> = new Set(
  DESKTOP_TOOL_NAMES.map((name) => `tool-${name}`),
);

/** 等待确认时的展示帧内容（`sigla_desktop_confirmation` 解出来的部分）。 */
export interface DesktopConfirmationSignal {
  readonly state: DesktopConfirmationState;
  readonly by: DesktopConfirmationSide | null;
  readonly byName?: string | null;
  readonly nodeId: string;
  readonly nodeName: string;
}

/** 一张错误卡（按码出固定文案；`name` / `lastSeenAt` 只有 `desktop_offline` 带）。 */
export interface DesktopErrorCardView {
  readonly kind: "error";
  readonly toolCallId: string;
  readonly code: DesktopErrorCode;
  readonly name: string | null;
  readonly lastSeenAt: string | null;
}

export type DesktopThreadCard =
  | { readonly kind: "browser"; readonly toolCallId: string; readonly card: DesktopBrowserCard }
  | { readonly kind: "file"; readonly toolCallId: string; readonly card: DesktopFileCard }
  | {
      readonly kind: "command";
      readonly toolCallId: string;
      readonly card: DesktopCommandCard;
      /** 已产生的输出（去掉 nonce 包装；终端卡给人看，不进模型）。 */
      readonly output: string;
    }
  /** 后台命令卡（SIGLA-2256）：实时状态由壳按 `commandId` 读 DO 镜像。 */
  | {
      readonly kind: "background";
      readonly toolCallId: string;
      readonly card: DesktopBackgroundCard;
    }
  | {
      readonly kind: "confirmation";
      readonly toolCallId: string;
      readonly card: DesktopConfirmationCard;
      /** true = 还在等待（状态来自展示帧，不是 tool 结果）。 */
      readonly live: boolean;
    }
  | DesktopErrorCardView;

/** 一条 bot 消息里的桌面节点卡，按 tool part 在消息里的顺序。 */
export function desktopCardsOf(
  message: UIMessage,
  live: Readonly<Record<string, DesktopConfirmationSignal>> = {},
): DesktopThreadCard[] {
  const cards: DesktopThreadCard[] = [];
  for (const raw of message.parts) {
    if (!DESKTOP_PARTS.has(raw.type)) continue;
    const part = raw as unknown as Record<string, unknown>;
    const toolCallId = part["toolCallId"];
    if (typeof toolCallId !== "string") continue;
    // 确认卡的 `action` 用这条 part 自己的工具名（拒绝 / 超时卡片按工具区分）。
    const action = raw.type.slice("tool-".length);
    const output = isRecord(part["output"]) ? part["output"] : null;
    if (part["state"] !== "output-available" || output === null) {
      const signal = live[toolCallId];
      if (signal !== undefined)
        cards.push({
          kind: "confirmation",
          toolCallId,
          card: {
            kind: "desktop.confirmation",
            state: signal.state,
            by: signal.by,
            byName: signal.byName ?? null,
            action,
            executionTarget: { kind: "desktop", nodeId: signal.nodeId, name: signal.nodeName },
          },
          live: true,
        });
      continue;
    }
    const error = typeof output["error"] === "string" ? output["error"] : null;
    if (error !== null && isConfirmationError(error)) {
      const card = confirmationCardOf(output, action);
      if (card !== null) cards.push({ kind: "confirmation", toolCallId, card, live: false });
      continue;
    }
    if (error !== null && isCardError(error)) {
      // 超时也带一张终端卡（已产生的输出与「超时」状态都在卡上）；没有卡才回固定文案卡。
      if (error === "command_timeout" || error === "desktop_stopped") {
        const command = commandCardOf(output);
        if (command !== null) {
          cards.push({
            kind: "command",
            toolCallId,
            card: command,
            output: commandOutputOf(output),
          });
          continue;
        }
      }
      cards.push({
        kind: "error",
        toolCallId,
        code: error,
        name: typeof output["name"] === "string" ? output["name"] : null,
        lastSeenAt: typeof output["lastSeenAt"] === "string" ? output["lastSeenAt"] : null,
      });
      continue;
    }
    for (const item of outputCards(output)) {
      const card = decodeDesktopCard(item);
      if (card === null) continue;
      cards.push(
        card.kind === "desktop.browser"
          ? { kind: "browser", toolCallId, card }
          : card.kind === "desktop.file"
            ? { kind: "file", toolCallId, card }
            : card.kind === "desktop.command"
              ? { kind: "command", toolCallId, card, output: commandOutputOf(output) }
              : card.kind === "desktop.background"
                ? { kind: "background", toolCallId, card }
                : { kind: "confirmation", toolCallId, card, live: false },
      );
    }
  }
  return cards;
}

/** 线程里的卡片渲染键（一张卡一个）。 */
export function desktopCardKey(card: DesktopThreadCard): string {
  switch (card.kind) {
    case "browser":
      return `desktop.browser:${card.toolCallId}`;
    case "file":
      return `desktop.file:${card.toolCallId}`;
    case "command":
      return `desktop.command:${card.toolCallId}`;
    case "background":
      return `desktop.background:${card.toolCallId}`;
    case "confirmation":
      return `desktop.confirmation:${card.toolCallId}`;
    case "error":
      return `desktop.error:${card.code}:${card.toolCallId}`;
  }
}

function outputCards(output: Record<string, unknown>): readonly unknown[] {
  const cards = output["cards"];
  return Array.isArray(cards) ? cards : [];
}

function isConfirmationError(code: string): code is DesktopErrorCode {
  return (DESKTOP_CONFIRMATION_ERROR_CODES as readonly string[]).includes(code);
}

function isCardError(code: string): code is DesktopErrorCode {
  return (DESKTOP_CARD_ERROR_CODES as readonly string[]).includes(code);
}

/** 确认终态：优先用 tool 结果里的卡，缺了按错误码合成（拒绝 / 超时 / 你不在电脑前）。 */
function confirmationCardOf(
  output: Record<string, unknown>,
  action: string,
): DesktopConfirmationCard | null {
  for (const item of outputCards(output)) {
    const card = decodeDesktopCard(item);
    if (card !== null && card.kind === "desktop.confirmation") return card;
  }
  const state =
    output["error"] === "confirmation_denied"
      ? "denied"
      : output["error"] === "confirmation_timeout"
        ? "timeout"
        : "user_away";
  const target = isRecord(output["executionTarget"]) ? output["executionTarget"] : null;
  const nodeId = target?.["nodeId"];
  const name = target?.["name"];
  if (typeof nodeId !== "string" || typeof name !== "string") return null;
  return {
    kind: "desktop.confirmation",
    state,
    by: null,
    action,
    executionTarget: { kind: "desktop", nodeId, name },
  };
}

/** 命令输出（去掉 nonce 包装）；不是字符串 → 空。 */
function commandOutputOf(output: Record<string, unknown>): string {
  return typeof output["output"] === "string" ? unwrapUntrustedContent(output["output"]) : "";
}

/** 超时结果里的终端卡（`output.cards` 里第一张）；没有 → null。 */
function commandCardOf(output: Record<string, unknown>): DesktopCommandCard | null {
  for (const item of outputCards(output)) {
    const card = decodeDesktopCard(item);
    if (card !== null && card.kind === "desktop.command") return card;
  }
  return null;
}

/** 形状不对 → null（不猜、不补）；未知 kind → null。 */
function decodeDesktopCard(
  value: unknown,
):
  | DesktopBrowserCard
  | DesktopConfirmationCard
  | DesktopFileCard
  | DesktopCommandCard
  | DesktopBackgroundCard
  | null {
  if (!isRecord(value)) return null;
  const target = decodeTarget(value["executionTarget"]);
  if (target === null) return null;
  if (value["kind"] === "desktop.browser") {
    const { url, title, tabId, capturedAt } = value;
    if (!text(url) || typeof title !== "string" || !text(tabId) || !text(capturedAt)) return null;
    return { kind: "desktop.browser", url, title, tabId, capturedAt, executionTarget: target };
  }
  if (value["kind"] === "desktop.file") return decodeFileCard(value, target);
  if (value["kind"] === "desktop.command") return decodeCommandCard(value, target);
  if (value["kind"] === "desktop.background") {
    const { commandId, command, cwd, startedAt, side } = value;
    if (!text(commandId) || !text(command) || !text(cwd) || !text(startedAt)) return null;
    if (side !== "desktop" && side !== "phone" && side !== "trusted") return null;
    return {
      kind: "desktop.background",
      commandId,
      command,
      cwd,
      startedAt,
      side,
      executionTarget: target,
    };
  }
  if (value["kind"] === "desktop.confirmation") {
    const { state, by, action } = value;
    const byName = value["byName"] ?? null;
    if (byName !== null && typeof byName !== "string") return null;
    if (!oneOf(DESKTOP_CONFIRMATION_STATES, state) || !text(action)) return null;
    const side =
      by === null || by === undefined
        ? null
        : oneOf(DESKTOP_CONFIRMATION_SIDES, by)
          ? by
          : undefined;
    if (side === undefined) return null;
    return {
      kind: "desktop.confirmation",
      state,
      by: side,
      byName,
      action,
      executionTarget: target,
    };
  }
  return null;
}

function decodeFileCard(
  value: Record<string, unknown>,
  target: DesktopFileCard["executionTarget"],
): DesktopFileCard | null {
  const { op, path, count, sizeBytes, lines, overwrote, computerPath } = value;
  if (op !== "list" && op !== "read" && op !== "write" && op !== "copy") return null;
  if (!text(path)) return null;
  const card: {
    -readonly [K in keyof DesktopFileCard]: DesktopFileCard[K];
  } = { kind: "desktop.file", op, path, executionTarget: target };
  if (count !== undefined) {
    if (!count0(count)) return null;
    card.count = count;
  }
  if (sizeBytes !== undefined) {
    if (!count0(sizeBytes)) return null;
    card.sizeBytes = sizeBytes;
  }
  if (lines !== undefined) {
    if (
      !isRecord(lines) ||
      !count0(lines["from"]) ||
      !count0(lines["count"]) ||
      !count0(lines["total"])
    )
      return null;
    card.lines = { from: lines["from"], count: lines["count"], total: lines["total"] };
  }
  if (overwrote !== undefined) {
    if (typeof overwrote !== "boolean") return null;
    card.overwrote = overwrote;
  }
  if (computerPath !== undefined) {
    if (!text(computerPath)) return null;
    card.computerPath = computerPath;
  }
  return card;
}

function decodeCommandCard(
  value: Record<string, unknown>,
  target: DesktopCommandCard["executionTarget"],
): DesktopCommandCard | null {
  const { command, cwd, status, exitCode, durationMs, timeoutSec, side } = value;
  const truncated = value["truncated"];
  const leftover = value["leftoverProcesses"];
  const byName = value["byName"] ?? null;
  if (
    !text(command) ||
    !text(cwd) ||
    (status !== "exited" && status !== "timeout" && status !== "stopped")
  )
    return null;
  if (exitCode !== null && !count0(exitCode)) return null;
  if (status === "exited" && exitCode === null) return null;
  if (status !== "exited" && exitCode !== null) return null;
  if (!count0(durationMs)) return null;
  if (!(count0(timeoutSec) && timeoutSec >= 1 && timeoutSec <= 600)) return null;
  if (truncated !== undefined && typeof truncated !== "boolean") return null;
  if (leftover !== undefined && !(count0(leftover) && leftover > 0)) return null;
  if (byName !== null && typeof byName !== "string") return null;
  if (side !== "desktop" && side !== "phone" && side !== "trusted") return null;
  return {
    kind: "desktop.command",
    command,
    cwd,
    status,
    exitCode,
    durationMs,
    timeoutSec,
    ...(truncated === true ? { truncated: true as const } : {}),
    ...(leftover === undefined ? {} : { leftoverProcesses: leftover }),
    ...(byName === null ? {} : { byName }),
    side,
    executionTarget: target,
  };
}

function count0(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function decodeTarget(value: unknown): DesktopBrowserCard["executionTarget"] | null {
  if (!isRecord(value)) return null;
  if (value["kind"] === "computer") return { kind: "computer" };
  const { nodeId, name } = value;
  if (value["kind"] !== "desktop" || !text(nodeId) || !text(name)) return null;
  return { kind: "desktop", nodeId, name };
}

function text(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((known) => known === value);
}
