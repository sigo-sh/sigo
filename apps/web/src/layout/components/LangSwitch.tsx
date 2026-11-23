import { useLingui } from "@lingui/react/macro";
import { useLocation } from "@tanstack/react-router";
import { Globe } from "lucide-react";

import { isSupportedLocale, LOCALES } from "@sigla/i18n-locales";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { FlatDropdownMenuContent } from "@sigla/uikit/ui/flat";

import { useNavigate } from "@/platform/routing/useNavigate";

/**
 * 语言切换器 —— 一串可选语言项、选中即切换 locale，语义是**菜单**，故走 @sigla/uikit
 * `DropdownMenu`（Radix，白拿 role=menu / 方向键 / typeahead / 点击外部关闭），不再手写
 * `<details>` 下拉。
 *
 * 列表 = `@sigla/i18n-locales` 的 `LOCALES` 全集（ADR-0094 单一声明式 registry），顺序即数组顺序
 * （产品定义）。这里不再做任何过滤——registry 与实有 catalog 一致由 locales.registry.test.ts 兜底，
 * 过滤只会把「登记了却没建 catalog」这类错误藏起来。
 *
 * ⚠️「列出来」≠「有译文」：多数 locale 目前是空 catalog、逐条回退英文源文本。
 */
export function LangSwitch() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const location = useLocation();
  // 当前语言 = URL 语言前缀（与 switchTo 同一判据）；前缀缺失时不标任何选中项。
  const currentLocale = location.pathname.split("/")[1];
  const activeLocale = isSupportedLocale(currentLocale) ? currentLocale : "";

  const switchTo = (lang: string) => {
    // 替换 URL 路径中的语言前缀。正常情况下 URL 总含语言前缀（如 /zh-CN/trade）；
    // else 分支仅作防御性 fallback，确保边界情况也能正确插入前缀。
    // 前缀判定必须与路由闸（$locale.tsx 的 isSupportedLocale）同一判据，否则两边对同一 URL 结论相反。
    const segments = location.pathname.split("/");
    if (isSupportedLocale(segments[1])) {
      segments[1] = lang;
    } else {
      segments.splice(1, 0, lang);
    }
    const newPath = segments.join("/") + location.searchStr;
    navigate(newPath, { replace: true });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="regular"
          iconOnly
          aria-label={t`Language`}
          data-testid="lang-switch"
        >
          <Globe className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <FlatDropdownMenuContent align="end">
        {/* jojo 稿：单选组标出当前语言；重选当前项 = 原地替换同一 URL，无副作用 */}
        <DropdownMenuRadioGroup value={activeLocale} onValueChange={switchTo}>
          {LOCALES.map((row) => (
            <DropdownMenuRadioItem
              key={row.lang}
              value={row.lang}
              data-testid={`lang-option-${row.lang}`}
            >
              {row.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </FlatDropdownMenuContent>
    </DropdownMenu>
  );
}
