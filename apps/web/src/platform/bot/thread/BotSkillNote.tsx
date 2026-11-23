// 自写 skill 回执行（SIGLA-2489，ADR-0307 §8；形态照记忆行 `BotMemoryNote`）：bot 当场写完的 skill（`save_skill` 的 `saved`）不出确认卡，在
// 那条回答里出一行灰字。读模型 `skillWriteNotesOf`（`@sigla/bot`）。
// - 可撤销（`live`）：Saved / Updated skill · name vN — changeNote，修改附字段 diff 摘要；`Undo` · `View`；撤销后整行换成结果说明。
// - 已被改过（`changed`）：`Changed since` + `View history`，不再给撤销。
// 视觉以设计稿票为准（文字是草稿）。
import { msg, plural } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { BotOwnerSession } from "@sigla/bot";
import type { SkillFieldChangeView, SkillWriteNote } from "@sigla/skills";
import { Button } from "@sigla/uikit/ui/button";

import { scheduleSkillSearch } from "./scheduleSkill";

/** 回执行的撤销在途 / 发起。 */
export interface SkillWriteUndo {
  /** 正在撤销的那张审批；没有 → null。 */
  readonly approvalId: string | null;
  readonly onUndo: (approvalId: string) => void;
}

export function BotSkillNotes({
  notes,
  undo,
  botId,
}: {
  readonly notes: readonly SkillWriteNote[];
  readonly undo: SkillWriteUndo;
  readonly botId?: string;
}) {
  if (notes.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {notes.map((note) => (
        <BotSkillNote key={note.toolCallId} note={note} undo={undo} botId={botId} />
      ))}
    </div>
  );
}

function useFieldLabel(): (change: SkillFieldChangeView) => string {
  const { t } = useLingui();
  return (change) => {
    switch (change.field) {
      case "name":
        return t({ message: "Name", context: "bot-skill-field" });
      case "title":
        return t({ message: "Title", context: "bot-skill-field" });
      case "description":
        return t({ message: "Description", context: "bot-skill-field" });
      case "body":
        return t({ message: "Instructions", context: "bot-skill-field" });
      case "reference":
        return change.path ?? t({ message: "Reference", context: "bot-skill-field" });
      case "requiredConnections":
        return t({ message: "Required connections", context: "bot-skill-field" });
    }
  };
}

function BotSkillNote({
  note,
  undo,
  botId,
}: {
  readonly note: SkillWriteNote;
  readonly undo: SkillWriteUndo;
  readonly botId: string | undefined;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const fieldLabel = useFieldLabel();
  const { change } = note;
  const testId = `bot-skill-note-${note.approvalId}`;
  const name = change.name;

  if (note.state === "undone") {
    const parent = String(change.parentVersion ?? change.version);
    return (
      <span data-testid={testId} data-state="undone" className="text-text-3 text-label leading-4">
        {change.kind === "created"
          ? i18n._(msg({ message: `Undone. Skill “${name}” deleted.` }))
          : i18n._(msg({ message: `Undone. “${name}” is back to v${parent}.` }))}
      </span>
    );
  }

  const version = String(change.version);
  const title =
    change.kind === "created"
      ? i18n._(msg({ message: `Saved skill · ${name} v${version}` }))
      : i18n._(msg({ message: `Updated skill · ${name} v${version}` }));
  // 字段 diff 摘要：文字字段带增删行数（正文 +2 −1），名字 / 需要的连接只列名
  const fields = change.fields
    .map((field) =>
      field.added + field.removed === 0
        ? fieldLabel(field)
        : `${fieldLabel(field)} +${String(field.added)} −${String(field.removed)}`,
    )
    .join(" · ");
  const link = (label: string, history: boolean, testIdSuffix: string) => (
    <Link
      to="/$locale/bot/skills/$skillId"
      params={{ locale, skillId: change.skillId }}
      search={history ? { tab: "history" } : {}}
      className="text-foreground font-medium hover:opacity-80"
      data-testid={`bot-skill-note-${testIdSuffix}`}
    >
      {label}
    </Link>
  );

  return (
    <div
      data-testid={testId}
      data-state={note.state}
      className="text-label flex flex-wrap items-baseline gap-x-2 gap-y-0.5 leading-4"
    >
      <span className="text-muted-foreground">{title}</span>
      <span className="break-words">{`— ${change.changeNote}`}</span>
      {fields !== "" && <span className="text-text-3">{fields}</span>}
      {note.state === "live" ? (
        <>
          <Button
            type="button"
            variant="link"
            size="small"
            className="text-foreground text-label h-auto p-0 leading-4 hover:no-underline hover:opacity-80"
            loading={undo.approvalId === note.approvalId}
            disabled={undo.approvalId !== null}
            data-testid="bot-skill-note-undo"
            onClick={() => undo.onUndo(note.approvalId)}
          >
            {t`Undo`}
          </Button>
          {link(t({ message: "View", context: "bot-skill-note" }), false, "view")}
          {/* 「定期执行」（ADR-0307 §9.5 / ADR-0370 §6）：本线程预填 task 文案并点名这份 skill，所有者补时间后发送 */}
          {botId !== undefined && (
            <Link
              to="/$locale/bot/$botId"
              params={{ locale, botId }}
              search={scheduleSkillSearch(i18n, {
                label: name,
              })}
              className="text-foreground font-medium hover:opacity-80"
              data-testid="bot-skill-note-schedule"
            >
              {t`Run it on a schedule`}
            </Link>
          )}
        </>
      ) : (
        <>
          <span className="text-muted-foreground">{t`Changed since`}</span>
          {link(t`View history`, true, "history")}
        </>
      )}
    </div>
  );
}
