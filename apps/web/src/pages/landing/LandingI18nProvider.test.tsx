import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Trans } from "@lingui/react";

import type { Locale } from "@sigla/i18n-locales";

import { createLandingI18n } from "./landingI18n";
import { LandingI18nProvider } from "./LandingI18nProvider";

const MESSAGE_ID = "Trade everything.";

function renderLandingCopy(locale: Locale, translation: string): string {
  const child: ReactNode = <Trans id={MESSAGE_ID} />;
  return renderToStaticMarkup(
    <LandingI18nProvider locale={locale} messages={{ [MESSAGE_ID]: translation }}>
      {child}
    </LandingI18nProvider>,
  );
}

describe("LandingI18nProvider", () => {
  it("为不同 prerender 创建互不共享状态的 Lingui 实例", () => {
    const germanI18n = createLandingI18n("de-DE", { [MESSAGE_ID]: "Alles handeln." });
    const englishI18n = createLandingI18n("en-US", { [MESSAGE_ID]: "Trade everything." });

    expect(germanI18n).not.toBe(englishI18n);
    expect(germanI18n.locale).toBe("de-DE");
    expect(germanI18n._(MESSAGE_ID)).toBe("Alles handeln.");
    expect(englishI18n.locale).toBe("en-US");
    expect(englishI18n._(MESSAGE_ID)).toBe("Trade everything.");
  });

  it("为每次静态渲染创建独立 locale 状态，不泄漏上一次消息", () => {
    expect(renderLandingCopy("de-DE", "Alles handeln.")).toContain("Alles handeln.");
    expect(renderLandingCopy("en-US", "Trade everything.")).toContain("Trade everything.");
    expect(renderLandingCopy("de-DE", "Alles neu handeln.")).toContain("Alles neu handeln.");
  });
});
