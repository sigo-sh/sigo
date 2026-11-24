import {
  useId,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { MAX_TERMINAL_INPUT_BYTES } from "@herdbeat/terminals/contract";
import { Button, Label, Textarea } from "./ui/index.js";
import type { CommandResult } from "./viewer-commands.js";

// 每个 UTF-16 单元最多占 3 个 UTF-8 字节，额外预留一个回车。
const MAX_DRAFT_LENGTH = Math.floor((MAX_TERMINAL_INPUT_BYTES - 1) / 3);

export function TerminalReply({
  connected,
  draft,
  setDraft,
  writable,
  onSend,
}: {
  connected: boolean;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  writable: boolean;
  onSend: (input: string) => Promise<CommandResult>;
}) {
  const draftId = useId();
  const composing = useRef(false);
  const [sending, setSending] = useState(false);

  async function send() {
    if (!writable || !draft || sending) return;
    setSending(true);
    const result = await onSend(draft.replaceAll("\n", "\r") + "\r");
    if (result !== "unsent")
      setDraft((current) => (current === draft ? "" : current));
    setSending(false);
  }

  if (!connected && !draft) return null;
  return (
    <form
      className="terminal-reply"
      onSubmit={(event) => {
        event.preventDefault();
        if (!composing.current) void send();
      }}
    >
      <Label htmlFor={draftId}>Reply draft</Label>
      <Textarea
        id={draftId}
        rows={3}
        maxLength={MAX_DRAFT_LENGTH}
        value={draft}
        readOnly={sending}
        onChange={(event) => setDraft(event.target.value)}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onBlur={() => {
          composing.current = false;
        }}
        onKeyDown={(event) => {
          if (
            event.key !== "Enter" ||
            event.shiftKey ||
            composing.current ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return;
          if (writable) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <Button
        type="submit"
        variant="primary"
        disabled={!writable || !draft || sending}
      >
        Send reply
      </Button>
    </form>
  );
}
