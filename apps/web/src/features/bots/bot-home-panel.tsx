import {
  formatBotRelativeTime,
  type BotDocument,
  type BotDocumentKind,
  type BotSummary,
} from "@sigo/bots/contract";
import { ArrowLeft, FileText, Pause, Play, Settings, Trash2, X } from "lucide-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  BotAvatar,
  Button,
  cn,
} from "../../ui/index.ts";
import { useNow } from "../workbench/use-now.ts";

type HomeTab = "tasks" | "materials";

/**
 * Collapsible right-hand Bot home panel (DeskBotChat board, Decision 0051).
 * Hosts the Tasks tab, Materials tab (viewing and editing SOUL.md & MEMORY.md),
 * and Bot settings (pause/resume and delete confirmation).
 */
export function BotHomePanel({
  bot,
  documents,
  savingDocument,
  updatingBot,
  deletingBot,
  onClose,
  onSaveDocument,
  onTogglePause,
  onDelete,
}: {
  bot: BotSummary;
  documents: readonly BotDocument[];
  savingDocument: boolean;
  updatingBot: boolean;
  deletingBot: boolean;
  onClose: () => void;
  onSaveDocument: (kind: BotDocumentKind, content: string) => Promise<void>;
  onTogglePause: () => void;
  onDelete: () => void;
}) {
  const [tab, setTab] = useState<HomeTab>("materials");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editingKind, setEditingKind] = useState<BotDocumentKind | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const now = useNow();

  const isPaused = bot.status === "paused";
  const statusLine = isPaused
    ? "Paused"
    : bot.runtime === "cloud"
      ? "Cloud environment"
      : "Local environment";

  const activeDocument = editingKind
    ? documents.find((doc) => doc.kind === editingKind)
    : undefined;

  function openEditor(doc: BotDocument) {
    setSettingsOpen(false);
    setEditingKind(doc.kind);
    setDraft(doc.content);
  }

  async function saveEditor() {
    if (!editingKind) return;
    await onSaveDocument(editingKind, draft);
    setEditingKind(null);
  }

  function docMeta(doc: BotDocument): string {
    const ago = formatBotRelativeTime(doc.updatedAt, now);
    if (doc.kind === "soul") {
      return `Role and rules · ${doc.updatedBy === "user" ? "you edited" : `${bot.name} updated`} ${ago}`;
    }
    const notesLabel =
      bot.memoryNoteCount === 1 ? "1 note saved" : `${bot.memoryNoteCount} notes saved`;
    return `Memory · ${notesLabel} · ${ago}`;
  }

  return (
    <aside
      id="bot-home"
      data-slot="bot-home-panel"
      aria-label={`${bot.name} home`}
      className="m-2 ml-0 flex w-85 flex-none flex-col overflow-hidden rounded-panel bg-surface-card ring-1 ring-line-hair"
    >
      <div className="flex items-center justify-end gap-1 px-2.5 pt-2.5">
        <button
          type="button"
          aria-label="Bot settings"
          aria-pressed={settingsOpen}
          onClick={() => {
            setEditingKind(null);
            setSettingsOpen((open) => !open);
          }}
          className={cn(
            "grid size-7 cursor-pointer place-items-center rounded-capsule border-0 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-line-focus",
            settingsOpen
              ? "bg-fill-strong text-fg"
              : "bg-transparent text-fg-subtle hover:bg-fill-hover hover:text-fg",
          )}
        >
          <Settings aria-hidden="true" className="size-4" />
        </button>
        <button
          type="button"
          aria-label="Collapse home"
          onClick={onClose}
          className="grid size-7 cursor-pointer place-items-center rounded-capsule border-0 bg-transparent text-fg-subtle transition-colors outline-none hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus"
        >
          <X aria-hidden="true" className="size-3.5" />
        </button>
      </div>

      {/* Bot identity header */}
      <div className="flex flex-col items-center gap-1.5 px-5 pb-4">
        <BotAvatar seed={bot.avatar.seed} tone={bot.avatar.tone} size="lg" muted={isPaused} />
        <h2 className="m-0 mt-0.5 text-title font-bold text-fg">{bot.name}</h2>
        <span className="text-body text-fg-muted">{statusLine}</span>

        {!settingsOpen && !editingKind && (
          <div
            role="tablist"
            aria-label="Home"
            className="mt-2 flex gap-0.5 rounded-capsule bg-fill-regular p-0.5"
          >
            {(
              [
                { id: "tasks", label: "Tasks" },
                { id: "materials", label: "Materials" },
              ] as const
            ).map((item) => {
              const selected = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTab(item.id)}
                  className={cn(
                    "h-7 cursor-pointer rounded-capsule border-0 px-4 text-body transition-colors outline-none focus-visible:ring-2 focus-visible:ring-line-focus",
                    selected
                      ? "bg-fill-segment-on font-semibold text-fg"
                      : "bg-transparent font-normal text-fg-muted hover:text-fg",
                  )}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-4.5 overflow-auto px-4 pb-4">
        {settingsOpen ? (
          <section aria-label="Bot settings" className="flex flex-col gap-3">
            <h3 className="m-0 px-1 text-body font-bold text-fg">Bot settings</h3>
            <div className="overflow-hidden rounded-card bg-fill-regular">
              <button
                type="button"
                disabled={updatingBot}
                data-slot="bot-pause-button"
                onClick={onTogglePause}
                className="flex h-11 w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-3 text-left text-body text-fg transition-colors outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus disabled:opacity-50"
              >
                {isPaused ? (
                  <Play aria-hidden="true" className="size-4 flex-none text-fg-muted" />
                ) : (
                  <Pause aria-hidden="true" className="size-4 flex-none text-fg-muted" />
                )}
                <span className="flex-1">{isPaused ? "Resume Bot" : "Pause Bot"}</span>
              </button>
              <button
                type="button"
                disabled={deletingBot}
                data-slot="bot-delete-button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="flex h-11 w-full cursor-pointer items-center gap-2.5 border-0 border-t border-line-hair bg-transparent px-3 text-left text-body text-danger transition-colors outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus disabled:opacity-50"
              >
                <Trash2 aria-hidden="true" className="size-4 flex-none" />
                <span className="flex-1">Delete Bot</span>
              </button>
            </div>
          </section>
        ) : activeDocument ? (
          <section
            aria-label={`Edit ${activeDocument.fileName}`}
            className="flex min-h-0 flex-1 flex-col gap-3"
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Back to Materials"
                onClick={() => setEditingKind(null)}
                className="grid size-7 cursor-pointer place-items-center rounded-capsule border-0 bg-fill-regular text-fg-muted transition-colors outline-none hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus"
              >
                <ArrowLeft aria-hidden="true" className="size-3.5" />
              </button>
              <h3 className="m-0 flex-1 font-mono text-body font-semibold text-fg">
                {activeDocument.fileName}
              </h3>
              <Button
                type="button"
                size="small"
                variant="primary"
                disabled={savingDocument || draft === activeDocument.content}
                onClick={() => void saveEditor()}
              >
                {savingDocument ? "Saving…" : "Save"}
              </Button>
            </div>
            <label className="flex min-h-0 flex-1 flex-col">
              <span className="sr-only">{activeDocument.fileName} contents</span>
              <textarea
                data-slot="bot-document-editor"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                className="min-h-64 flex-1 resize-none rounded-card border-0 bg-fill-regular p-3 font-mono text-label text-fg outline-none focus-visible:ring-2 focus-visible:ring-line-focus"
              />
            </label>
          </section>
        ) : tab === "tasks" ? (
          <section aria-label="Tasks" className="flex flex-col gap-2">
            <h3 className="m-0 px-1 text-body font-bold text-fg">Tasks</h3>
            <div className="rounded-card bg-fill-regular px-3.5 py-4 text-body text-fg-subtle">
              No tasks yet. Send a message in the conversation to assign work.
            </div>
          </section>
        ) : (
          <section aria-label="Rules and memory" className="flex flex-col gap-1.5">
            <h3 className="m-0 px-1 text-body font-bold text-fg">Rules and memory</h3>
            <div className="overflow-hidden rounded-card bg-fill-regular">
              {documents.map((doc, index) => (
                <button
                  key={doc.kind}
                  type="button"
                  data-slot="bot-material-row"
                  data-doc-kind={doc.kind}
                  onClick={() => openEditor(doc)}
                  className={cn(
                    "flex h-12 w-full cursor-pointer items-center gap-2.5 border-0 bg-transparent px-3 text-left text-fg transition-colors outline-none hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus",
                    index > 0 && "border-t border-line-hair",
                  )}
                >
                  <span className="grid size-7 flex-none place-items-center rounded-tile bg-surface-card text-fg-muted">
                    <FileText aria-hidden="true" className="size-3.5" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-mono text-label font-medium text-fg">
                      {doc.fileName}
                    </span>
                    <span className="truncate text-caption text-fg-subtle">{docMeta(doc)}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {bot.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes {bot.name}, its conversation history, SOUL.md, and MEMORY.md
              from this computer.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deletingBot}
              onClick={() => {
                setConfirmDeleteOpen(false);
                onDelete();
              }}
            >
              Delete Bot
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}
