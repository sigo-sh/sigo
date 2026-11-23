import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

/** 设备页与手机确认弹窗共用的电脑名：「MacBook Pro · Sigla Desktop」/「Chrome on Windows · Web」。 */
export function computerName(
  i18n: I18n,
  computer: { readonly label: string | null; readonly client: string },
): string {
  const label = computer.label ?? i18n._(msg`Computer`);
  return computer.client === "desktop" ? `${label} · Sigla Desktop` : `${label} · Web`;
}
