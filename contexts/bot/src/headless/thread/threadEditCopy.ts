// 线程消息编辑 / 撤回的失败文案（SIG-256，ADR-0365 §8）：服务端拒收码 → 用户文案。
// 两壳逐字相同，所以写在内核：壳传自己的 `i18n`，拿成句的字符串去 toast / 行内提示（先例 ADR-0243）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

type Translator = Pick<I18n, "_">;

/** 编辑失败：只对本人消息开放，其余按通用失败。 */
export function threadEditErrorMessage(i18n: Translator, code: string): string {
  if (code === "edit_window_closed")
    return i18n._(msg`Messages can only be edited in the first 15 minutes.`);
  if (code === "already_removed") return i18n._(msg`This message was already unsent.`);
  if (code === "not_own_message") return i18n._(msg`You can only edit your own messages.`);
  if (code === "message_not_found") return i18n._(msg`This message is no longer available.`);
  return i18n._(msg`Couldn’t save. Try again.`);
}

/** 撤回失败：墓碑 / 权限 / 已不可见各有说法，其余按通用失败。 */
export function threadRemoveErrorMessage(i18n: Translator, code: string): string {
  if (code === "already_removed") return i18n._(msg`This message was already unsent.`);
  if (code === "not_own_message") return i18n._(msg`You can only unsend your own messages.`);
  if (code === "message_not_found") return i18n._(msg`This message is no longer available.`);
  return i18n._(msg`Couldn’t unsend the message. Try again.`);
}
