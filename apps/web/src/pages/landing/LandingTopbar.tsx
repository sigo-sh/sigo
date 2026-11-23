/**
 * landing 顶栏（设计稿 `header`）：brand + 居中导航 + 语言 / 主题两枚圆形图标按钮。
 * 导航三项（Agent / Trade / App）窄屏收起，照稿 720px 断点。
 */
import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import type { LandingReadyLocale } from "@sigla/i18n-locales";
import { Button } from "@sigla/uikit/ui/button";

import { appHomeLink, defaultTradeLink } from "@/platform/routing/appEntry";
import { SiglaMark } from "@/platform/shell/SiglaMark";
import { useThemeStore } from "@/platform/theme/theme";

import { pairLink } from "./landingLinks";
import { LandingLocaleSwitcher } from "./LandingLocaleSwitcher";

const NAV_LINK_CLASSES =
  "text-body text-muted-foreground hover:text-foreground py-3 transition-colors";

function ThemeToggle() {
  const { t } = useLingui();

  return (
    <Button
      variant="outline"
      radius="full"
      size="large"
      iconOnly
      className="size-11"
      aria-label={t`Toggle theme`}
      // 只在事件里读 store，不进渲染依赖：主题值来自 localStorage，客户端首渲拿到的可能与
      // 预渲染产物（恒 dark）不同 —— 一旦拿它渲文案/图标就是一处 hydration mismatch。
      // DOM 上的深浅色由 `__root.tsx` 的 THEME_BOOTSTRAP 在 paint 前定好，与本按钮同一个 key。
      onClick={() => {
        const { theme, setTheme } = useThemeStore.getState();
        setTheme(theme === "dark" ? "light" : "dark");
      }}
      data-testid="landing-theme-toggle"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" />
      </svg>
    </Button>
  );
}

interface LandingTopbarProps {
  readonly locale: LandingReadyLocale;
}

export function LandingTopbar({ locale }: LandingTopbarProps) {
  const { t } = useLingui();
  return (
    <header className="relative flex items-center justify-between gap-4 px-4 py-4 min-[720px]:px-11">
      <a
        href="#top"
        className="text-title-lg text-foreground flex min-h-11 items-center gap-2 font-semibold"
      >
        <SiglaMark className="size-6" />
        <span>
          <Trans context="brand">Sigla</Trans>
        </span>
      </a>
      <nav
        aria-label={t`Primary navigation`}
        className="absolute left-1/2 hidden -translate-x-1/2 gap-7 min-[720px]:flex"
      >
        <Link {...appHomeLink(locale)} data-testid="landing-nav-agent" className={NAV_LINK_CLASSES}>
          <Trans>Agent</Trans>
        </Link>
        <Link
          {...defaultTradeLink(locale)}
          data-testid="landing-nav-trade"
          className={NAV_LINK_CLASSES}
        >
          <Trans>Trade</Trans>
        </Link>
        <Link {...pairLink(locale)} data-testid="landing-nav-app" className={NAV_LINK_CLASSES}>
          <Trans>App</Trans>
        </Link>
      </nav>
      <div className="flex items-center gap-2">
        <LandingLocaleSwitcher locale={locale} />
        <ThemeToggle />
      </div>
    </header>
  );
}
