/**
 * landing 语言切换（设计稿右上角地球按钮）：下拉列出 `LOCALES` 全集，与 app 内 `LangSwitch` 同一份名单、
 * 同一套 `DropdownMenu`（白拿 role=menu / 方向键 / typeahead / 点击外部关闭）。名字取母语写法（endonym），**永不翻译**。
 *
 * 选中后的去向取决于该 locale 有没有**已发布的 landing 产物**（`servesOwnLanding`，ADR-0105）：
 *   · 有 → **整页导航**到那份静态产物（`window.location.assign`）。两个 landing 是两份独立文档
 *     （各自的 `lang` / head / OG / catalog），整页导航才拿得到目标产物本身；软导航只会在同一份文档里
 *     换 React 树，`<html lang>` 与 `<head>` 不会跟着换。
 *   · 没有 → 这个语言还没有 landing 译文，不伪造一份英文的「该语言页面」（会被索引成语言错配副本），
 *     而是直接进该语言的 app 首页（Bot）。
 *
 * 🔴 **不做浏览器语言自动跳转**：只在用户显式选择时导航（每个 landing URL 是独立可索引产物，
 * 按 `Accept-Language` 甩人会让 canonical 与实际落地页长期不一致）。
 */
import { useLingui } from "@lingui/react/macro";
import { useNavigate } from "@tanstack/react-router";

import {
  isLandingReadyLocale,
  isSupportedLocale,
  LOCALES,
  type LandingReadyLocale,
} from "@sigla/i18n-locales";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent } from "@sigla/uikit/ui/flat";

import { appHomeLink } from "@/platform/routing/appEntry";

import { landingPath } from "./landingSeo";

interface LandingLocaleSwitcherProps {
  /** 当前产物的 locale——单选组据此标出当前项。 */
  readonly locale: LandingReadyLocale;
}

export function LandingLocaleSwitcher({ locale }: LandingLocaleSwitcherProps) {
  const { t } = useLingui();
  const navigate = useNavigate();

  const switchTo = (next: string) => {
    if (!isSupportedLocale(next) || next === locale) return;
    if (isLandingReadyLocale(next)) {
      window.location.assign(landingPath(next));
      return;
    }
    void navigate(appHomeLink(next));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          radius="full"
          size="large"
          iconOnly
          className="size-11"
          aria-label={t`Switch language`}
          data-testid="landing-locale-switch"
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18" />
            <path d="M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3Z" />
          </svg>
        </Button>
      </DropdownMenuTrigger>
      <FlatDropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={locale} onValueChange={switchTo}>
          {LOCALES.map((row) => (
            <DropdownMenuRadioItem
              key={row.lang}
              value={row.lang}
              lang={row.lang}
              data-testid={`landing-locale-option-${row.lang}`}
            >
              {row.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}
