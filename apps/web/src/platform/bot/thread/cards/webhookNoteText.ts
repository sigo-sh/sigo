// 来件降级说明的文案（SIGLA-2440 / 2441）：线程来件卡与设置页投递记录共用。字段名照抄来件，不翻译。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { WebhookParseNote } from "@sigla/routines";

/** 降级说明文案（来件卡与投递记录共用）。 */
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
