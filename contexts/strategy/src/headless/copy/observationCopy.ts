// 观察点库的文案投影（SIG-211 / SIG-213；原 web `pages/strategies/observations/observationCopy.ts` 与 mobile 同名文件逐字相同，
// SIG-53 合并时下沉）：给出什么（Gives）、读到哪些行情（Reads）、「被谁用」一行的说明。业务判断（能否更新、引用了几条策略）
// 在 `domain/calculators/observationUsage`，这里只挑措辞。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type { CustomObservationListItem, CustomObservationUse } from "../../index";

/** 代码读到的 DSL 全局名 → 白话；开高低收合成一个「价格」。没列的（以后新加的全局）原样显示。 */
const READ_LABELS: Readonly<Record<string, MessageDescriptor>> = {
  open: msg`Price`,
  high: msg`Price`,
  low: msg`Price`,
  close: msg`Price`,
  volume: msg`Volume`,
  candle: msg`Candle data`,
  strategy: msg`Position`,
};

export function readsLabel(i18n: I18n, reads: readonly string[]): string {
  const labels = [
    ...new Set(reads.map((name) => (READ_LABELS[name] ? i18n._(READ_LABELS[name]) : name))),
  ];
  return labels.length === 0 ? "—" : labels.join(", ");
}

export function givesLabel(i18n: I18n, output: CustomObservationListItem["output"]): string {
  return output === "boolean" ? i18n._(msg`True or false`) : i18n._(msg`A number`);
}

/** 「被谁用」一行的说明：哪一版钉着哪个修订；不是最新版本的那行是部署跑着的旧版本。 */
export function usageLine(i18n: I18n, use: CustomObservationUse): string {
  const version = use.versionNumber;
  const revision = use.revision;
  if (use.latestVersion) {
    return i18n._(msg({ message: `v${ph({ version })} uses v${ph({ revision })}` }));
  }
  return i18n._(msg({ message: `Deployment on v${ph({ version })} uses v${ph({ revision })}` }));
}
