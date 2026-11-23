// 助记词名的展示（ADR-0182：用户可见的组叫助记词）：落盘的默认名是英文规范串「Recovery phrase N」（wallet 起名、N 只增不减），
// 展示时按 App 语言渲染；用户改过的名字原样显示。默认名序号由 wallet 读模型算好（`LocalWalletView.defaultNumber`），本模块不另认格式。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

/** 落盘名 + wallet 读模型给的默认名序号（`undefined` = 用户改过的名字）。 */
export interface RecoveryPhraseNameSource {
  readonly name: string;
  readonly defaultNumber: number | undefined;
}

export function recoveryPhraseName(i18n: I18n, phrase: RecoveryPhraseNameSource): string {
  const number = phrase.defaultNumber;
  if (number === undefined) return phrase.name;
  return i18n._(
    msg({
      message: `Recovery phrase ${ph({ number })}`,
      comment: "Default name of a recovery phrase (a group of derived accounts). N only increases.",
    }),
  );
}

/** 组件里用：按当前语言把助记词名渲染出来（同 {@link recoveryPhraseName}）。 */
export function useRecoveryPhraseName(): (phrase: RecoveryPhraseNameSource) => string {
  const { i18n } = useLingui();
  return (phrase) => recoveryPhraseName(i18n, phrase);
}
