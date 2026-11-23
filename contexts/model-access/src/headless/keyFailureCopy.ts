// key 失效的用户文案（ADR-0241 §2，SIGLA-1994，稿 web/mobile-bot-models · chat · list）。两壳逐字相同，所以写在内核：壳传 `i18n`，
// 拿成句的字符串去渲染（ADR-0243 取代 ADR-0059 决策 1 的这一处）。macro 只在编译期展开，catalog 仍归壳（ADR-0095）。
import type { I18n } from "@lingui/core";
import { msg, ph, plural } from "@lingui/core/macro";

import type { KeyFailure, ModelProvider } from "@sigla/agent-tooling";

import { providerDisplayName } from "../domain/value-objects/model/modelCatalog";

type Translator = Pick<I18n, "_" | "date">;

export interface KeyNoticeCopy {
  readonly title: string;
  readonly body: string;
}

/** 状态变化时刻：今天只写时分，更早的带上日期。 */
export function statusSinceText(i18n: Translator, iso: string): string {
  const at = new Date(iso);
  const today = at.toDateString() === new Date().toDateString();
  return i18n.date(at, {
    ...(today ? {} : { month: "short", day: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function titleOf(i18n: Translator, reason: KeyFailure["reason"], name: string): string {
  return reason === "invalid_key"
    ? i18n._(msg({ message: `Your ${ph({ name })} key stopped working` }))
    : i18n._(msg({ message: `Your ${ph({ name })} account is out of credit` }));
}

function leadOf(i18n: Translator, reason: KeyFailure["reason"], name: string, time: string) {
  return reason === "invalid_key"
    ? i18n._(msg({ message: `${ph({ name })} rejected the key at ${ph({ time })}.` }))
    : i18n._(msg({ message: `${ph({ name })} stopped at ${ph({ time })}.` }));
}

function pausedScope(i18n: Translator, failure: KeyFailure): string {
  const count = failure.pausedRoutines;
  if (failure.chat) {
    return count === 0
      ? i18n._(msg`Chat is paused.`)
      : i18n._(
          msg({
            message: plural(count, {
              one: "Chat and # routine are paused.",
              other: "Chat and # routines are paused.",
            }),
          }),
        );
  }
  return count === 0
    ? i18n._(msg`The watch model is paused.`)
    : i18n._(
        msg({
          message: plural(count, {
            one: "The watch model and # routine are paused.",
            other: "The watch model and # routines are paused.",
          }),
        }),
      );
}

/** 另一个槽还好才说它还好：一把 key 占两个槽、或另一个槽也坏了，这句都不成立。 */
function unaffected(
  i18n: Translator,
  failure: KeyFailure,
  failures: readonly KeyFailure[],
): string | null {
  if (failure.chat && failure.check) return null;
  if (failure.chat) {
    return failures.some((other) => other.check)
      ? null
      : i18n._(msg`Routines on the watch model still run.`);
  }
  return failures.some((other) => other.chat) ? null : i18n._(msg`Chat still works.`);
}

/** 模型设置页顶部的失效卡：哪个槽和几个 Routine 暂停、另一个槽照常。`failures` = 当前全部失效。 */
export function keyFailureNoticeCopy(
  i18n: Translator,
  failure: KeyFailure,
  failures: readonly KeyFailure[],
): KeyNoticeCopy {
  const name = providerDisplayName(failure.provider, failure.endpointName);
  const time = statusSinceText(i18n, failure.since);
  const rest = unaffected(i18n, failure, failures);
  return {
    title: titleOf(i18n, failure.reason, name),
    body: [
      leadOf(i18n, failure.reason, name, time),
      pausedScope(i18n, failure),
      ...(rest === null ? [] : [rest]),
    ].join(" "),
  };
}

/** 线程输入框失效卡要的字段（核心 `ChatKeyBlock` 结构化满足它；model-access 不依赖核心）。 */
export interface ChatKeyBlockInput {
  readonly reason: "invalid_key" | "out_of_credit";
  /** 点名的服务商；只拿到拒绝码、读模型还没回时 null。 */
  readonly provider: ModelProvider | null;
  /** 点名的是自定义端点时它的名称。 */
  readonly endpointName: string | null;
  readonly since: string | null;
}

/** 线程输入框上方的失效卡。只有拒绝码、读模型还没回时不点名，也不编时刻。 */
export function chatKeyNoticeCopy(i18n: Translator, block: ChatKeyBlockInput): KeyNoticeCopy {
  const { reason, provider, endpointName, since } = block;
  if (provider === null || since === null) {
    return reason === "invalid_key"
      ? {
          title: i18n._(msg`Your API key stopped working`),
          body: i18n._(msg`Your provider rejected the key. Fix it, or stop using your own key.`),
        }
      : {
          title: i18n._(msg`Your API key is out of credit`),
          body: i18n._(
            msg`Top up or raise the spending limit with your provider, or stop using your own key.`,
          ),
        };
  }
  const name = providerDisplayName(provider, endpointName);
  const lead = leadOf(i18n, reason, name, statusSinceText(i18n, since));
  const next =
    reason === "invalid_key"
      ? i18n._(msg`Replace it, switch the chat model, or stop using your own keys.`)
      : i18n._(msg`Top up, switch the chat model, or stop using your own keys.`);
  return { title: titleOf(i18n, reason, name), body: `${lead} ${next}` };
}

/** bot 行的暂停原因。行上有「Paused」徽标（web）就不再说一遍。 */
export function botRowKeyReason(
  i18n: Translator,
  failure: Pick<KeyFailure, "provider" | "endpointName" | "reason">,
  { badge }: { readonly badge: boolean },
): string {
  const name = providerDisplayName(failure.provider, failure.endpointName);
  if (failure.reason === "invalid_key") {
    return badge
      ? i18n._(
          msg({
            message: `Your ${ph({ name })} key stopped working. Replace it or switch models.`,
          }),
        )
      : i18n._(
          msg({
            message: `Paused: your ${ph({ name })} key stopped working. Replace it or switch models.`,
          }),
        );
  }
  return badge
    ? i18n._(
        msg({ message: `Your ${ph({ name })} account is out of credit. Top up or switch models.` }),
      )
    : i18n._(
        msg({
          message: `Paused: your ${ph({ name })} account is out of credit. Top up or switch models.`,
        }),
      );
}
