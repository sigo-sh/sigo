/**
 * landing hero 文案块（设计稿 `main`）：状态 pill + 两行标题 + 副标题 + 两枚 CTA。
 *
 * 🔴 **server-safe**：本模块在构建期被 prerender 求值，禁 web3 / 浏览器全局。
 */
import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import type { LandingReadyLocale } from "@sigla/i18n-locales";
import { cn } from "@sigla/uikit/lib/utils";
import { buttonVariants } from "@sigla/uikit/ui/button";

import { appHomeLink } from "@/platform/routing/appEntry";

import { pairLink } from "./landingLinks";

const CTA_CLASSES = "text-body-lg h-11 px-5.5 font-medium";

interface LandingHeroProps {
  readonly locale: LandingReadyLocale;
}

export function LandingHero({ locale }: LandingHeroProps) {
  return (
    <div
      id="top"
      data-testid="landing-hero"
      className="relative box-content flex max-w-140 flex-col items-start gap-4 px-4 pt-2 min-[720px]:gap-5.5 min-[720px]:px-11 min-[720px]:pt-21"
    >
      <p className="text-label text-muted-foreground border-border inline-flex items-center gap-2.5 rounded-full border px-3.5 py-1.75">
        <span aria-hidden="true" className="bg-long size-1.5 rounded-full" />
        <span>
          <Trans>Live on Hyperliquid</Trans>
        </span>
      </p>
      <h1 className="text-display-lg leading-[1.15] font-medium tracking-[-0.02em] min-[720px]:text-[44px]">
        <span className="block">
          <Trans>Your personal</Trans>
        </span>
        <span className="text-muted-foreground block">
          <Trans>AI trading agent.</Trans>
        </span>
      </h1>
      <p className="text-title text-muted-foreground leading-[1.6]">
        <Trans>It researches, watches the market and trades within the limits you set.</Trans>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          {...appHomeLink(locale)}
          data-testid="landing-launch-cta"
          className={cn(buttonVariants({ variant: "secondary", radius: "full" }), CTA_CLASSES)}
        >
          <Trans>Launch App</Trans>
        </Link>
        <Link
          {...pairLink(locale)}
          data-testid="landing-download-cta"
          className={cn(
            buttonVariants({ variant: "outline", radius: "full" }),
            CTA_CLASSES,
            "bg-background/70",
          )}
        >
          <Trans>Download App</Trans>
        </Link>
      </div>
    </div>
  );
}
