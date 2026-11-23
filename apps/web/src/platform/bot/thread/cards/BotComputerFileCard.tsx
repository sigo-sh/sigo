// 云电脑文件卡（SIGLA-2200，规格 `docs/bot/computer.md` §9.1；视觉照 Sigla Design `web-bot-computer-cards`，web Bot 独立页与
// 交易页侧栏 Bot tab 共用）。读模型在 `@sigla/bot` 的 `computerFilesOf` / `computerCardsOf`，这里只格式化：
// - `read_file`：一行「Read + 路径 + 行范围」，不展示内容；
// - `write_file` / `edit_file`：路径 + diff（来自结构化入参），头部给增删行数，展开看 diff；新建文件只出前 8 行、余下折叠。
// 失败的调用不出卡（设计稿没有失败态，正文会说明）；`font-code` 是真等宽系统字体栈（ADR-0184 Addendum）。
import { useState } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ChevronDown, FileText, PenLine } from "lucide-react";

import type { ComputerFileDiffRow, ComputerFileView } from "@sigla/execution-target";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { BotExecutionTargetLabel } from "./BotExecutionTargetLabel";

/** 一行 diff：符号列 28 px（设计稿），新增 / 删除各自带 10% 底色。 */
function DiffRow({ row }: { row: ComputerFileDiffRow }) {
  return (
    <div
      className={cn(
        "flex min-w-0 pr-3",
        row.sign === "+" && "bg-long/10",
        row.sign === "-" && "bg-short/10",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "w-7 shrink-0 text-center",
          row.sign === "+" ? "text-long" : row.sign === "-" ? "text-short" : "text-text-3",
        )}
      >
        {row.sign === " " ? "" : row.sign}
      </span>
      <span
        className={cn(
          "min-w-0 truncate whitespace-pre",
          row.sign === " " ? "text-muted-foreground" : "text-foreground",
        )}
      >
        {row.text === "" ? " " : row.text}
      </span>
    </div>
  );
}

function ReadFileCard({ view }: { view: Extract<ComputerFileView, { tool: "read" }> }) {
  const { t } = useLingui();
  const range =
    view.firstLine !== null && view.lastLine !== null ? (
      <Trans>
        Lines {view.firstLine}–{view.lastLine}
      </Trans>
    ) : null;
  return (
    <div
      data-testid={`bot-computer-file-${view.toolCallId}`}
      data-tool="read_file"
      className="bg-fill-2 rounded-container text-label flex min-h-8 min-w-0 items-center gap-2 px-3"
    >
      <FileText className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
      <span className="text-muted-foreground shrink-0">{t`Read`}</span>
      <span
        title={view.path}
        className="font-code min-w-0 flex-1 truncate"
        data-testid="bot-computer-file-path"
      >
        {view.path}
      </span>
      {range !== null && (
        <span
          className="text-text-3 shrink-0 whitespace-nowrap"
          data-testid="bot-computer-file-range"
        >
          {range}
        </span>
      )}
    </div>
  );
}

function DiffFileCard({ view }: { view: Extract<ComputerFileView, { tool: "write" | "edit" }> }) {
  const { t } = useLingui();
  // 用户点过以用户为准；没点过按设计稿默认展开（新建 / 编辑都直接给 diff）。
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? true;
  const verb =
    view.verb === "created" ? t`Created` : view.verb === "updated" ? t`Updated` : t`Edited`;
  return (
    <div
      data-testid={`bot-computer-file-${view.toolCallId}`}
      data-tool={view.tool === "write" ? "write_file" : "edit_file"}
      className="ring-border rounded-container flex min-w-0 flex-col overflow-hidden ring-1"
    >
      <div className="text-label flex min-h-9 min-w-0 items-center gap-2 py-1.5 pr-1.5 pl-3">
        <PenLine className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
        <span className="text-muted-foreground shrink-0">{verb}</span>
        <span
          title={view.path}
          className="font-code min-w-0 flex-1 truncate"
          data-testid="bot-computer-file-path"
        >
          {view.path}
        </span>
        <span className="text-long shrink-0" data-testid="bot-computer-file-adds">
          {`+${String(view.adds)}`}
        </span>
        {view.dels > 0 && (
          <span className="text-short shrink-0" data-testid="bot-computer-file-dels">
            {`−${String(view.dels)}`}
          </span>
        )}
        <Button
          variant="ghost"
          size="small"
          iconOnly
          aria-label={open ? t`Hide changes` : t`Show changes`}
          aria-expanded={open}
          onClick={() => setToggled(!open)}
          className="text-muted-foreground shrink-0"
        >
          <ChevronDown className={cn("size-3.5", open && "rotate-180")} aria-hidden="true" />
        </Button>
      </div>
      {open && (
        <div
          className="bg-fill-3 border-border font-code text-caption flex min-w-0 flex-col overflow-hidden border-t py-1.5 leading-[18px]"
          data-testid="bot-computer-file-diff"
        >
          {view.rows.map((row, index) => (
            // diff 行没有稳定 id，按位置即身份（只读、不重排）。
            <DiffRow key={index} row={row} />
          ))}
          {view.more > 0 && (
            <span
              className="text-text-3 pt-1 pr-3 pl-7 font-sans"
              data-testid="bot-computer-file-more"
            >
              <Plural value={view.more} one="# more line" other="# more lines" />
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function BotComputerFileCard({ view }: { view: ComputerFileView }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <BotExecutionTargetLabel target={view.executionTarget} />
      {view.tool === "read" ? <ReadFileCard view={view} /> : <DiffFileCard view={view} />}
    </div>
  );
}
