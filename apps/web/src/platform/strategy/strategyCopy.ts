// web 壳的策略文案（SIGLA-1881；SIGLA-2189 挪到 platform，对话里的策略抽屉也用）：相对时间、写失败一句（带 web 措辞：「在手机上恢复」）。
// 暂停 / 停止原因、回测失败、版本出处两壳共用，归 `@sigla/strategy/shell`（SIG-160）。相对时间交给 Intl 按 locale 出。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import { formatDate } from "@sigla/shared-kernel";
import type { StrategyErrorInfo } from "@sigla/strategy";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 相对时间：一小时内按分钟、一天内按小时、一周内按天（Intl 会出「yesterday」），更早给日期。 */
export function relativeWhen(at: number, locale: string, now: number = Date.now()): string {
  const elapsed = Math.max(0, now - at);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" });
  if (elapsed < HOUR) return rtf.format(-Math.max(1, Math.floor(elapsed / MINUTE)), "minute");
  if (elapsed < DAY) return rtf.format(-Math.floor(elapsed / HOUR), "hour");
  if (elapsed < 7 * DAY) return rtf.format(-Math.floor(elapsed / DAY), "day");
  return formatDate(at, locale);
}

/**
 * 启动 / 暂停 / 恢复 / 换版本写失败的一句（服务端错误码 → 文案，同 mobile `deploymentCopy.lifecycleFailure`；错误先经
 * `readStrategyError`（`@sigla/strategy/shell`） 判别）。
 */
export function lifecycleFailure(i18n: I18n, info: StrategyErrorInfo): string {
  const { failure } = info;
  switch (info.code) {
    case "SCRIPT_FAILED":
      return failure?.location === null || failure === null
        ? i18n._(
            msg({
              message: `The script failed while warming up: ${ph({ message: failure?.message ?? "" })}`,
            }),
          )
        : i18n._(
            msg({
              message: `The script failed while warming up, line ${ph({ line: failure.location.line })}: ${ph({ message: failure.message })}`,
            }),
          );
    case "DEPLOYMENT_QUOTA_EXCEEDED":
      return i18n._(msg`All active slots are in use. Stop one to start another.`);
    case "POSITION_DRIFT":
      return i18n._(msg`The position on Hyperliquid changed. Review it on your phone.`);
    case "OUTCOME_UNKNOWN":
      return i18n._(msg`An order result is still being checked. Try again once it’s reconciled.`);
    case "DELEGATION_INACTIVE":
      return i18n._(msg`Bot trading isn’t allowed on your account. Turn it back on to resume.`);
    case "DELEGATION_EXPIRING":
      return i18n._(msg`Bot trading ends within 24 hours. Renew it to resume.`);
    case "KILL_SWITCH":
      return i18n._(msg`Bot trading is stopped. Turn it back on, then resume on your phone.`);
    case "NO_MARKET_DATA":
      return info.archiveStale
        ? i18n._(msg`Market data is behind. Try again in a moment.`)
        : i18n._(msg`There’s no market data for this coin yet.`);
    case "ACCOUNT_READ_BUSY":
      return info.retryAfterSeconds === null
        ? i18n._(msg`Hyperliquid is busy. Try again in a moment.`)
        : i18n._(
            msg({
              message: `Hyperliquid is busy. Try again in ${ph({ seconds: info.retryAfterSeconds })}s.`,
            }),
          );
    case "DEPLOYMENT_STOPPED":
      return i18n._(msg`This deployment has already stopped.`);
    default:
      return i18n._(msg`Something went wrong. Please try again.`);
  }
}
