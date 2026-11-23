// 记忆行（SIGLA-2023，稿 `web-bot-chat` memory=saved / mixed / edge）：bot 当场写进画像（`save_profile_entry` /
// `retire_profile_entry` 的 `saved` / `not_saved`）不出确认卡，在那条回答里出一行灰字。读模型 `profileMemoryNotesOf`（`@sigla/bot`）。
// - 可撤销（`live`）：标题 + 正文（替换 = 旧正文划线 → 新正文）+ `Undo`；撤销后整行换成结果说明。
// - 已被改过（`changed`）：`Changed since` + `View in Profile`，不再给撤销。
// - 没写成：`Couldn’t remember this`；写满另给 `Your profile is full.` + `Review`。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { ProfileMemoryNote } from "@sigla/bot";
import { profileMemoryNoteView } from "@sigla/bot/shell";
import { Button } from "@sigla/uikit/ui/button";

/** 记忆行的撤销在途 / 发起。 */
export interface MemoryUndo {
  /** 正在撤销的那张审批；没有 → null。 */
  readonly approvalId: string | null;
  readonly onUndo: (approvalId: string) => void;
}

export function BotMemoryNotes({
  notes,
  undo,
}: {
  readonly notes: readonly ProfileMemoryNote[];
  readonly undo: MemoryUndo;
}) {
  if (notes.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {notes.map((note) => (
        <BotMemoryNote key={note.toolCallId} note={note} undo={undo} />
      ))}
    </div>
  );
}

function BotMemoryNote({
  note,
  undo,
}: {
  readonly note: ProfileMemoryNote;
  readonly undo: MemoryUndo;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const testId = `bot-memory-note-${note.approvalId}`;

  if (note.kind !== "not_remembered" && note.state === "undone") {
    const before = note.before ?? "";
    return (
      <span data-testid={testId} data-state="undone" className="text-text-3 text-label leading-4">
        {note.kind === "remembered"
          ? t`Undone. Removed from your profile.`
          : note.kind === "updated"
            ? i18n._(msg({ message: `Undone. Back to “${ph({ before })}”.` }))
            : t`Undone. Back in your profile.`}
      </span>
    );
  }

  const title =
    note.kind === "remembered"
      ? t`Remembered`
      : note.kind === "updated"
        ? t`Updated`
        : note.kind === "no_longer_remembered"
          ? t`No longer remembered`
          : t`Couldn’t remember this`;
  // 退役：退掉的那条划线、没有新正文；替换：旧 → 新（派生在 `@sigla/bot`，与 mobile 同一份）
  const { struck, body: shown, changed, full, undoable } = profileMemoryNoteView(note);
  const profileLink = (label: string) => (
    <Link
      to="/$locale/bot/settings"
      params={{ locale }}
      hash="profile"
      className="text-foreground font-medium hover:opacity-80"
    >
      {label}
    </Link>
  );

  return (
    <div
      data-testid={testId}
      data-state={note.kind === "not_remembered" ? "not_remembered" : note.state}
      className="text-label flex flex-wrap items-baseline gap-x-2 gap-y-0.5 leading-4"
    >
      <span className="text-muted-foreground">{title}</span>
      {struck !== null && (
        <span className="text-text-3 line-clamp-2 break-words line-through">{struck}</span>
      )}
      {struck !== null && shown !== null && (
        <span className="text-text-3" aria-hidden="true">
          {"→"}
        </span>
      )}
      {shown !== null && <span className="break-words">{shown}</span>}
      {undoable && (
        <Button
          type="button"
          variant="link"
          size="small"
          className="text-foreground text-label h-auto p-0 leading-4 hover:no-underline hover:opacity-80"
          loading={undo.approvalId === note.approvalId}
          disabled={undo.approvalId !== null}
          data-testid="bot-memory-undo"
          onClick={() => undo.onUndo(note.approvalId)}
        >
          {t`Undo`}
        </Button>
      )}
      {full && (
        <>
          <span className="text-muted-foreground">{t`Your profile is full.`}</span>
          {profileLink(t({ message: "Review", context: "bot-profile-full" }))}
        </>
      )}
      {changed && (
        <>
          <span className="text-muted-foreground">{t`Changed since`}</span>
          {profileLink(t`View in Profile`)}
        </>
      )}
    </div>
  );
}
