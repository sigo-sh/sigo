// 画像条目的行内编辑（SIGLA-2023，稿 `web-bot-settings`）：新增 / 改写都在列表里就地展开，正文 1~280 字（上限与服务端同源，
// `@sigla/bot`）。用户手写或改写的条目一律记为「You」。写满（条数或总量）由服务端判，回 `profile_full`。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";

import {
  useAddProfileEntry,
  useUpdateProfileEntry,
  type BotOwnerSession,
  type ProfileEntryView,
} from "@sigla/bot";
import { PROFILE_ENTRY_MAX_LENGTH } from "@sigla/bot/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { useProfileFailureMessage } from "./profileFailureMessage";

export function ProfileEntryEditor({
  session,
  entry,
  onClose,
}: {
  readonly session: BotOwnerSession;
  /** 不传 = 新增。 */
  readonly entry?: ProfileEntryView | undefined;
  readonly onClose: () => void;
}) {
  const { t } = useLingui();
  const failureMessage = useProfileFailureMessage();
  const add = useAddProfileEntry(session);
  const update = useUpdateProfileEntry(session);
  const [body, setBody] = useState(entry?.body ?? "");
  const trimmed = body.trim();
  const saving = add.isPending || update.isPending;
  const error = add.error ?? update.error;

  const submit = () => {
    if (trimmed === "" || saving) return;
    if (entry === undefined) add.mutate(trimmed, { onSuccess: onClose });
    else update.mutate({ entryId: entry.entryId, body: trimmed }, { onSuccess: onClose });
  };

  return (
    <div className="flex flex-col gap-2" data-testid="bot-profile-editor">
      <Textarea
        ref={(element) => element?.focus()}
        data-testid="bot-profile-body"
        aria-label={t`Something every bot should know about you`}
        placeholder={t`For example: I mostly trade BTC and ETH perps and keep leverage under 5x.`}
        value={body}
        maxLength={PROFILE_ENTRY_MAX_LENGTH}
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit();
        }}
      />
      {error != null && (
        <p className="text-destructive text-label" role="alert">
          {failureMessage(error)}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="small" onClick={onClose}>
          {t`Cancel`}
        </Button>
        <Button
          variant="primary"
          size="small"
          data-testid="bot-profile-submit"
          loading={saving}
          disabled={trimmed === ""}
          onClick={submit}
        >
          {entry === undefined ? t`Add` : t`Save`}
        </Button>
      </div>
    </div>
  );
}
