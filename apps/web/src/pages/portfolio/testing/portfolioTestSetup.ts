import type { I18n } from "@lingui/core";

export function activatePortfolioTestI18n(i18n: I18n): void {
  i18n.load("en-US", {});
  i18n.activate("en-US");
}

export function installPortfolioDomMocks(): void {
  window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  });
  Element.prototype.scrollIntoView = () => undefined;
}
