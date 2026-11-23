import type { KeyboardEvent, MouseEvent } from "react";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

const INTERACTIVE_DESCENDANT_SELECTOR =
  'a, button, input, select, textarea, summary, [contenteditable="true"], [role="button"], [role="link"], [role="menuitem"], [tabindex]';

export function isFromInteractiveDescendant(
  event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>,
): boolean {
  if (!(event.target instanceof Element)) return false;
  const interactiveElement = event.target.closest(INTERACTIVE_DESCENDANT_SELECTOR);
  return interactiveElement !== null && interactiveElement !== event.currentTarget;
}

export function handleTraderRowKeyDown(
  event: KeyboardEvent<HTMLElement>,
  openTrader: () => void,
): void {
  if (event.key !== "Enter" || isFromInteractiveDescendant(event)) return;
  event.preventDefault();
  openTrader();
}

export function traderRowLabel(i18n: I18n, trader: { readonly traderLabel: string }): string {
  return i18n._(msg({ message: `Open trader ${ph({ trader: trader.traderLabel })}` }));
}
