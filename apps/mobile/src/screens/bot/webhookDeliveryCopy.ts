// 来件的共用展示约定（SIGLA-2440 / 2441 / 2447）：降级说明文案（信号字段顺序归内核 `webhookSignalEntries`），线程来件卡（chat/）与设置里的投递记录（routines/）共用，
// 所以住在两面的共同祖先 bot/（web 同名文案同一份）。字段名照抄来件，不翻译。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { WebhookParseNote } from "@sigla/routines";

export function useWebhookNoteText() {
  const { i18n } = useLingui();
  return (note: WebhookParseNote): string => {
    switch (note.kind) {
      case "invalid_field": {
        const field = note.field;
        return i18n._(
          msg({
            message: `“${field}” is invalid and was kept as raw text`,
            comment: "Routine thread: webhook delivery card, a signal field with an invalid value",
          }),
        );
      }
      case "not_json_object":
        return i18n._(
          msg({
            message: "Not a JSON object, so all of it was kept as raw text",
            comment: "Routine thread: webhook delivery card, body is not JSON",
          }),
        );
      case "extras_overflow": {
        const count = note.dropped;
        return i18n._(
          msg({
            message: `${count} extra values over the limit of 16 were kept as raw text`,
            comment: "Routine thread: webhook delivery card, too many numeric extras",
          }),
        );
      }
      case "redacted": {
        const field = note.field;
        return i18n._(
          msg({
            message: `“${field}” was hidden and never shown to the bot`,
            comment: "Routine thread: webhook delivery card, secret/token/password key redacted",
          }),
        );
      }
    }
  };
}
