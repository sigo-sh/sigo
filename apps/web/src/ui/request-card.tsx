import type * as React from "react";

import { cn } from "./lib/utils.ts";
import { waitedLabel } from "./lib/waited.ts";
import { StatusDot } from "./status-badge.tsx";

/** core 给出的一条请求选项：`key` 是要送进终端的按键（`1`、`2`…），`text` 是选项原文。 */
interface RequestOption {
  key: string;
  text: string;
}

/** Keys row in key mode: `key` passed to `onKey`, `glyph` rendered on cap, `label` for screen readers. */
const REQUEST_KEYS = [
  { key: "1", glyph: "1", label: "Send key 1" },
  { key: "2", glyph: "2", label: "Send key 2" },
  { key: "3", glyph: "3", label: "Send key 3" },
  { key: "enter", glyph: "⏎", label: "Send Enter" },
  { key: "escape", glyph: "esc", label: "Send Esc" },
] as const;

interface RequestCardProps extends Omit<React.ComponentProps<"section">, "children"> {
  /** 开始等你的时刻（毫秒时间戳）；「等你回复 · N 分钟」在组件里按 `now` 算。 */
  waitedSince: number | null;
  /** 当前时刻，由调用方的时钟给出，组件保持纯渲染。 */
  now: number;
  /** 问题文本（`status.msg`）。 */
  question: string;
  /** 除这一个以外还在等你的终端数；0 时不画「还有 N 个在等你 ⌘J」。 */
  others: number;
  /** core 给出的选项；传了就是选项模式（整行选项按钮），不传是按键模式（`1`–`3`、`⏎`、`esc`）。 */
  options?: readonly RequestOption[] | undefined;
  /** 按下一个键或选项：参数是要送进终端的按键名（`1`、`enter`、`escape`，或选项的 `key`）。 */
  onKey: (key: string) => void;
  /** 「在终端中处理」：切回终端视图。 */
  onTerminal: () => void;
}

/**
 * 桌面请求卡片（RequestCard 画板 `platform=desk`，决策 0031）：终端 blocked 时固定在对话输入框上方，
 * 琥珀底和描边只表示等你处理。任何模式都不推断、不高亮选项。
 */
function RequestCard({
  waitedSince,
  now,
  question,
  others,
  options,
  onKey,
  onTerminal,
  className,
  ...props
}: RequestCardProps) {
  const waited = waitedLabel(waitedSince, now);
  return (
    <section
      {...props}
      aria-label="Waiting for reply"
      data-slot="request-card"
      data-request-mode={options ? "options" : "keys"}
      className={cn(
        "flex flex-col gap-2 rounded-card bg-status-attention-dim px-3 pt-2.5 pb-3 text-fg ring-1 ring-status-attention-ring",
        className,
      )}
    >
      <div className="flex items-center gap-2 text-label">
        <StatusDot status="attention" className="h-4 w-3.5" />
        <span className="font-medium text-status-attention">
          {waited ? `Waiting for reply · ${waited}` : "Waiting for reply"}
        </span>
        <span className="flex-1" />
        {others > 0 && (
          <>
            <span className="text-fg-muted">
              {others === 1 ? "1 more needs you" : `${others} more need you`}
            </span>
            {/* 画板键帽：透明底加 `line` 细线；组件库 Kbd 的 fill-regular 底叠在琥珀底上对比度不够。 */}
            <kbd className="rounded-inner px-1.25 font-sans text-caption text-fg-muted ring-1 ring-line">
              ⌘J
            </kbd>
          </>
        )}
      </div>
      <p className="m-0 text-body leading-5 font-medium">{question}</p>
      {options ? (
        <div className="flex flex-col gap-1.5">
          {options.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => onKey(option.key)}
              className={cn(
                REPLY_BUTTON,
                "flex h-7.5 items-center gap-2.5 px-2.5 text-left text-body",
              )}
            >
              <span className="font-mono text-caption text-fg-subtle">{option.key}</span>{" "}
              <span>{option.text}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {REQUEST_KEYS.map((item) => (
            <button
              key={item.key}
              type="button"
              aria-label={item.label}
              onClick={() => onKey(item.key)}
              className={cn(REPLY_BUTTON, "h-6.5 min-w-7 px-2 font-mono text-label font-medium")}
            >
              {item.glyph}
            </button>
          ))}
          {/* Board uses fg-subtle; on the amber tint dark contrast is only 4.0, so use fg-muted. */}
          <span className="ml-1 text-label text-fg-muted">Keys go directly to the terminal</span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onTerminal}
            className="h-6.5 rounded-capsule px-2 text-label font-medium text-accent hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
          >
            Handle in terminal
          </button>
        </div>
      )}
    </section>
  );
}

/** 键和选项按钮共用：`surface-card` 底加一圈 `line`，不用琥珀填充。 */
const REPLY_BUTTON =
  "rounded-capsule bg-surface-card text-fg ring-1 ring-line hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none";

export { RequestCard };
export type { RequestCardProps, RequestOption };
