import { ArrowUp, ChevronRight, Clock, FileText, SquareTerminal } from "lucide-react";
import { useState } from "react";
import type * as React from "react";

import { cn } from "./lib/utils.ts";
import { RequestCard, type RequestCardProps } from "./request-card.tsx";

// 对话视图的展示形状：只描述界面要画什么，由调用方从对话记录（ADR-0012 数据层）或 fixture 映射过来。

/** 正文片段：字符串是普通文字，`{ code }` 是行内代码（等宽、淡底、`accent` 字）。 */
type ChatSpan = string | { code: string };

/** 工具调用行：命令（等宽）、读文件、思考（只写「思考 · N 秒」，决策 0030）。 */
interface ChatTool {
  id: string;
  kind: "command" | "file" | "thinking";
  label: string;
  /** 一句结果摘要；思考没有。 */
  summary?: string;
  /** 已完成：结尾画 `status-done` 圆点。 */
  done?: boolean;
  /** 展开后显示的原文；没有时展开只翻转箭头。 */
  detail?: string;
}

type ChatEntry =
  /** 对话切换（`/clear`、resume）处的分隔线：「新对话 · 10:12」。 */
  | { kind: "separator"; id: string; label: string; time: string }
  | { kind: "user"; id: string; text: string }
  | { kind: "agent"; id: string; spans: readonly ChatSpan[] }
  | { kind: "tools"; id: string; tools: readonly ChatTool[] }
  /** agent 列出的一组已完成条目（票号 + 名字）。 */
  | {
      kind: "checklist";
      id: string;
      title: string;
      items: readonly { id: string; label: string }[];
    };

/** 请求卡片的数据；回调由 ChatThread 的 `onKey` / `onTerminal` 给。 */
type ChatRequest = Omit<RequestCardProps, "onKey" | "onTerminal">;

interface ChatThreadProps {
  entries: readonly ChatEntry[];
  /** 终端 blocked 时的请求卡片，固定在输入框上方；`requestMode` 由有没有 `options` 决定。 */
  request?: ChatRequest | undefined;
  /** 发送输入框里的文字（已去掉首尾空白，非空）。发送即接管，送到同一个终端（决策 0012、0032）。 */
  onSend: (text: string) => void;
  /** 请求卡片上按下的键或选项。 */
  onKey: (key: string) => void;
  /** 请求卡片「在终端中处理」：切回终端视图。 */
  onTerminal: () => void;
  /** 放进 PaneCard 时不画自己的 `surface-card` 表面，跟随卡片。 */
  bare?: boolean;
  className?: string;
}

/**
 * 桌面对话视图（ChatThread 画板，决策 0028–0033）：消息贴底排列，工具调用折叠成一行，
 * 终端等你回复时输入框上方固定请求卡片。只做展示：不读对话记录、不直接写终端，全部经回调交给调用方。
 */
function ChatThread({
  entries,
  request,
  onSend,
  onKey,
  onTerminal,
  bare = false,
  className,
}: ChatThreadProps) {
  return (
    <div
      data-slot="chat-thread"
      className={cn(
        "flex h-full min-h-0 flex-col font-sans text-fg",
        !bare && "bg-surface-card",
        className,
      )}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-auto px-5 pt-4 pb-3.5">
        {/* mt-auto 让消息贴底，内容超高时仍能滚到最上面。 */}
        <div className="mt-auto flex flex-col gap-3.5 text-body leading-5">
          {entries.map((entry) => (
            <ChatEntryView key={entry.id} entry={entry} />
          ))}
        </div>
      </div>
      {request && (
        <RequestCard {...request} onKey={onKey} onTerminal={onTerminal} className="mx-3" />
      )}
      <ChatComposer onSend={onSend} />
    </div>
  );
}

function ChatEntryView({ entry }: { entry: ChatEntry }) {
  switch (entry.kind) {
    case "separator":
      return (
        <div
          role="separator"
          aria-label={entry.label}
          className="flex items-center gap-2.5 text-caption text-fg-subtle"
        >
          <span className="h-px flex-1 bg-line-hair" />
          <span>
            {entry.label} · {entry.time}
          </span>
          <span className="h-px flex-1 bg-line-hair" />
        </div>
      );
    case "user":
      return (
        <div className="max-w-[78%] self-end rounded-bubble bg-fill-segment px-3 py-2">
          {entry.text}
        </div>
      );
    case "agent":
      return (
        <p className="m-0">
          {entry.spans.map((span, index) =>
            typeof span === "string" ? (
              span
            ) : (
              <code
                // 片段没有稳定 id：整条消息只按块追加（决策 0033），不会中间插入，顺序就是身份。
                // oxlint-disable-next-line react/no-array-index-key -- 片段按块追加，顺序即身份
                key={index}
                className="rounded-inner bg-fill-segment px-1.25 py-px font-mono text-label text-accent"
              >
                {span.code}
              </code>
            ),
          )}
        </p>
      );
    case "tools":
      return (
        <div className="flex flex-col gap-0.5">
          {entry.tools.map((tool) => (
            <ChatToolRow key={tool.id} tool={tool} />
          ))}
        </div>
      );
    case "checklist":
      return (
        <div className="flex flex-col gap-1.5">
          <p className="m-0">{entry.title}</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0 text-label">
            {entry.items.map((item) => (
              <li key={item.id} className="flex items-center gap-2">
                <span aria-hidden="true" className="size-1.5 rounded-capsule bg-status-done" />
                <span className="w-16 font-mono text-fg-muted">{item.id}</span>
                <span className="text-fg-muted">{item.label}</span>
              </li>
            ))}
          </ul>
        </div>
      );
  }
}

const TOOL_ICONS = { command: SquareTerminal, file: FileText, thinking: Clock } as const;

function ChatToolRow({ tool }: { tool: ChatTool }) {
  const [expanded, setExpanded] = useState(false);
  const Icon = TOOL_ICONS[tool.kind];
  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className="flex h-7 w-full items-center gap-2 rounded-row px-2 text-left text-label text-fg-muted hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn("size-2.5 flex-none text-fg-subtle", expanded && "rotate-90")}
        />
        <Icon aria-hidden="true" className="size-3.25 flex-none" />
        <span className={cn("flex-none text-fg", tool.kind === "command" && "font-mono")}>
          {tool.label}
        </span>
        <span className="min-w-0 flex-1 truncate text-fg-subtle">{tool.summary}</span>
        {tool.done && (
          <>
            <span
              aria-hidden="true"
              className="size-1.5 flex-none rounded-capsule bg-status-done"
            />
            <span className="sr-only">, done</span>
          </>
        )}
      </button>
      {expanded && tool.detail && (
        <pre className="m-0 ml-7 overflow-auto font-mono text-label whitespace-pre-wrap text-fg-muted">
          {tool.detail}
        </pre>
      )}
    </>
  );
}

/** 输入框（决策 0032）：⏎ 发送、⇧⏎ 换行；输入法组合中按回车只确认候选，不发送。 */
function ChatComposer({ onSend }: { onSend: (text: string) => void }) {
  const [draft, setDraft] = useState("");
  function send() {
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft("");
  }
  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }
  return (
    <div className="mx-3 mt-2.5 mb-3 flex flex-col gap-1.5 rounded-card bg-fill-segment py-2 pr-2 pl-3 ring-1 ring-line-hair">
      <label className="flex">
        <span className="sr-only">Message claude</span>
        <textarea
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Message claude; sending takes control"
          className="min-h-10 flex-1 resize-none border-0 bg-transparent text-body leading-5 text-fg outline-none placeholder:text-fg-subtle"
        />
      </label>
      <div className="flex items-center gap-2">
        {/* Board uses fg-subtle; on fill-segment dark contrast is only 4.3, so use fg-muted. */}
        <span className="flex-1 text-caption text-fg-muted">
          ⏎ Send · ⇧⏎ New line · Input goes to the same terminal
        </span>
        <button
          type="button"
          aria-label="Send"
          onClick={send}
          className="grid size-7 place-items-center rounded-capsule bg-accent text-fg-on-accent focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
        >
          <ArrowUp aria-hidden="true" className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

export { ChatThread };
export type { ChatEntry, ChatRequest, ChatSpan, ChatThreadProps, ChatTool };
