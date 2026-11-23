// 记忆行的读模型（SIGLA-2022，ADR-0242 §13；两壳形态见 SIGLA-1983 canvas）：画像 tool 当场写完（`saved` / `not_saved`）不出确认卡，
// 在 bot 消息里出一行灰字——`Remembered` / `Updated` / `No longer remembered` / `Couldn't remember this`。状态三选一：
// - `undone`：用户撤销过（服务端在那张审批的执行结果上补了 `undoneAt`，回执挂在线程里）；
// - `changed`：写进去的那一版已经不在画像里了（用户改过 / 删了 / 又被替换），撤销不再可用（`Changed since · View in Profile`）；
// - `live`：还是当时那一版，可撤销。
// 判 `live` / `changed` 要看画像现状（SIGLA-2099）：画像还在加载 → `pending`（不出 `Undo` 也不出 `Changed since`，免得先闪 `Undo`
// 再翻成 `Changed since`）；画像拉取失败 → 按 `live` 给 `Undo`，撤销失败由服务端回 `ENTRY_CHANGED` 兜底（接口坏了也能撤销）。
import { getToolName, isToolUIPart, type UIMessage } from "ai";

import type { ApprovalThreadIndex } from "@sigla/agent-tooling";
import { isOneOf, isRecord } from "@sigla/shared-kernel/server";

import { decodeProfileWriteOutcome } from "../../domain/value-objects/profileOutcomeWire";
import {
  PROFILE_TOOL_NAMES,
  type ProfileEntryChange,
  type ProfileEntryView,
  type ProfileToolName,
  type ProfileWriteRejection,
} from "../../domain/value-objects/proposalProtocol";

export type ProfileMemoryNote =
  | {
      readonly approvalId: string;
      readonly toolCallId: string;
      readonly tool: ProfileToolName;
      /** 写成了：新增 / 替换 / 退役。 */
      readonly kind: "remembered" | "updated" | "no_longer_remembered";
      /** 新增 / 替换：写进去的正文；退役：退掉的那条。 */
      readonly body: string;
      /** 替换：被替换的旧正文；其余 null。 */
      readonly before: string | null;
      /** `pending`：画像还在加载，暂不判 `live` / `changed`（SIGLA-2099）。 */
      readonly state: "live" | "undone" | "changed" | "pending";
      /** 写进去（或退掉）的那条条目：`View in Profile` 定位用。 */
      readonly entryId: string;
    }
  | {
      readonly approvalId: string;
      readonly toolCallId: string;
      readonly tool: ProfileToolName;
      /** 没写成：写满 / 要改的条目已被改过。 */
      readonly kind: "not_remembered";
      /** 想写的正文（退役时是那条的正文）；意图坏形状时为空串。 */
      readonly body: string;
      readonly rejection: ProfileWriteRejection | "internal";
    };

/** 判记忆行状态用的画像现状（SIGLA-2099）：加载中 / 拉取失败 / 已到（在效条目）。 */
export type ProfileMemorySnapshot =
  | { readonly status: "loading" }
  | { readonly status: "unavailable" }
  | { readonly status: "ready"; readonly entries: readonly ProfileEntryView[] };

/**
 * 画像查询 → 判记忆行用的现状（壳只把查询结果原样传进来）：有数据就按数据判（重拉失败时手里那份仍算数）；没数据又失败了 →
 * `unavailable`；其余（首拉中 / 尚未启用）→ `loading`。
 */
export function profileMemorySnapshotOf(query: {
  readonly data: { readonly entries: readonly ProfileEntryView[] } | undefined;
  readonly isError: boolean;
}): ProfileMemorySnapshot {
  if (query.data !== undefined) return { status: "ready", entries: query.data.entries };
  return query.isError ? { status: "unavailable" } : { status: "loading" };
}

/** 意图里的正文（新增 / 替换给 `body`，退役给 `entry.body`）；拿不到 → 空串。 */
function intendedBody(intent: unknown): string {
  if (!isRecord(intent)) return "";
  if (typeof intent["body"] === "string") return intent["body"];
  const entry = intent["entry"];
  return isRecord(entry) && typeof entry["body"] === "string" ? entry["body"] : "";
}

/** 写进去的那一版还在不在画像里。 */
function stillCurrent(change: ProfileEntryChange, profile: readonly ProfileEntryView[]): boolean {
  const entry = profile.find((candidate) => candidate.entryId === change.entryId);
  if (change.kind === "retired") return entry === undefined;
  return entry !== undefined && entry.revision === change.revision;
}

/**
 * 一条 bot 消息里的记忆行（按 tool 调用顺序）。`thread` = 整条线程的审批索引（撤销后的回执在里面，执行结果以回执为准）；`profile` =
 * 现在的画像现状（判 `live` / `changed` / `pending`）。
 */
export function profileMemoryNotesOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
  profile: ProfileMemorySnapshot,
): ProfileMemoryNote[] {
  const notes: ProfileMemoryNote[] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part) || part.state !== "output-available") continue;
    const tool = getToolName(part);
    if (!isOneOf(PROFILE_TOOL_NAMES, tool)) continue;
    const output: unknown = part.output;
    if (
      !isRecord(output) ||
      (output["status"] !== "saved" && output["status"] !== "not_saved") ||
      typeof output["approvalId"] !== "string"
    )
      continue;
    const approvalId = output["approvalId"];
    // 撤销之后服务端把新结果写进回执；没有回执就用即时输出里的
    const result = thread.receipts.get(approvalId)?.result ?? output["result"];
    const base = { approvalId, toolCallId: part.toolCallId, tool } as const;
    const outcome = decodeProfileWriteOutcome(result);
    if (outcome === null || !outcome.ok) {
      notes.push({
        ...base,
        kind: "not_remembered",
        body: intendedBody(output["intent"]),
        rejection: outcome === null ? "internal" : outcome.error,
      });
      continue;
    }
    const { change } = outcome;
    const state =
      outcome.undoneAt !== null
        ? "undone"
        : profile.status === "loading"
          ? "pending"
          : profile.status === "unavailable" || stillCurrent(change, profile.entries)
            ? "live"
            : "changed";
    notes.push({
      ...base,
      kind:
        change.kind === "added"
          ? "remembered"
          : change.kind === "replaced"
            ? "updated"
            : "no_longer_remembered",
      body: change.body,
      before: change.kind === "replaced" ? change.before.body : null,
      state,
      entryId: change.entryId,
    });
  }
  return notes;
}

/** 画像 tool 在这条回答的第一段文字之前就调用了（一句话里既定规矩又提问）：记忆行排在正文前面，照 tool 调用先后。 */
export function profileMemoryLeadsText(message: UIMessage): boolean {
  const toolAt = message.parts.findIndex(
    (part) => isToolUIPart(part) && isOneOf(PROFILE_TOOL_NAMES, getToolName(part)),
  );
  const textAt = message.parts.findIndex((part) => part.type === "text" && part.text !== "");
  return toolAt >= 0 && (textAt < 0 || toolAt < textAt);
}

/** 一条记忆行要怎么画（两壳共用，SIGLA-2024）：划线的旧文 / 正文 / 已被改过 / 写满 / 可否撤销。已撤销的行壳只出结果说明，不读这里。 */
export interface ProfileMemoryNoteView {
  /** 划线的那段：替换 = 旧正文，退役 = 退掉的那条；其余 null。 */
  readonly struck: string | null;
  /** 正文（新增 / 替换 / 没写成的那条）；退役或空串 → null。 */
  readonly body: string | null;
  /** `Changed since · View in Profile`：写进去的那一版已不在画像里，或要改的条目已被改过。 */
  readonly changed: boolean;
  /** 写满没写成：`Your profile is full…` + `Review`。 */
  readonly full: boolean;
  /** 还是当时那一版：给 `Undo`（画像加载中的 `pending` 不给）。 */
  readonly undoable: boolean;
}

export function profileMemoryNoteView(note: ProfileMemoryNote): ProfileMemoryNoteView {
  const text = (value: string | null): string | null =>
    value === null || value === "" ? null : value;
  if (note.kind === "not_remembered")
    return {
      struck: null,
      body: text(note.body),
      changed: note.rejection === "entry_changed",
      full: note.rejection === "profile_full",
      undoable: false,
    };
  return {
    struck: text(
      note.kind === "updated"
        ? note.before
        : note.kind === "no_longer_remembered"
          ? note.body
          : null,
    ),
    body: note.kind === "no_longer_remembered" ? null : text(note.body),
    changed: note.state === "changed",
    full: false,
    undoable: note.state === "live",
  };
}
