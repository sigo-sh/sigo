/** landing footer（设计稿 `footer`）：风险声明 + 版权 · 隐私政策，贴底。 */
import { Trans } from "@lingui/react/macro";

export function LandingFooter() {
  return (
    <footer
      data-testid="landing-footer"
      className="text-caption text-muted-foreground absolute inset-x-4 bottom-4 flex flex-wrap gap-x-3 gap-y-0.5 min-[720px]:inset-x-11"
    >
      <span>
        <Trans>Trading perpetual futures involves substantial risk of loss.</Trans>
      </span>
      <span>
        <Trans>© 2026 Sigla</Trans> ·{" "}
        <a
          href="/privacy.html"
          className="hover:text-foreground underline-offset-2 hover:underline"
        >
          <Trans context="legal-link">Privacy</Trans>
        </a>
      </span>
    </footer>
  );
}
