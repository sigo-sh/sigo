// 「打开设置」卡（SIGLA-1934，ADR-0234 决策 3，`show_setting`）：标题是该设置项的名称 + chevron，点进对应设置分组 / Bot 设置页。
// 卡上只有 target，路由只在 `botCardHref` 翻译；映射不出（不该出现）就不可点。骨架同 Reconnect 卡的「标题 + 跳转」形。
import type { ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight, Settings } from "lucide-react";

import type { SettingsCard, SettingsTarget } from "@sigla/bot";
import { cn } from "@sigla/uikit";

import { botCardHref } from "./botCardHref";

function useSettingsTargetTitle(): (target: SettingsTarget) => string {
  const { t } = useLingui();
  return (target) => {
    switch (target) {
      case "settings":
        return t({ message: "Settings", context: "bot-settings-card" });
      case "account":
        return t({ message: "Account", context: "bot-settings-card" });
      case "security":
        return t({ message: "Security & privacy", context: "bot-settings-card" });
      case "general":
        return t({ message: "General", context: "bot-settings-card" });
      case "trading":
        return t({ message: "Trading", context: "bot-settings-card" });
      case "bot":
        return t({ message: "Bot settings", context: "bot-settings-card" });
      case "bot.trading":
        return t({ message: "Bot trading access", context: "bot-settings-card" });
      case "bot.models":
        return t({ message: "Models", context: "bot-settings-card" });
      case "bot.usage":
        return t({ message: "Usage", context: "bot-settings-card" });
      case "bot.profile":
        return t({ message: "Profile", context: "bot-settings-card" });
    }
  };
}

const CARD_CLASS = "bg-fill-2 rounded-container flex items-center gap-3 px-3 py-3";

export function BotSettingsCard({ card }: { readonly card: SettingsCard }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const titleOf = useSettingsTargetTitle();
  const route = botCardHref({ kind: "settings", target: card.target });
  const testId = `bot-card-core.settings:${card.target}`;
  const body: ReactNode = (
    <>
      <Settings className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="text-body block truncate leading-5 font-medium">
          {titleOf(card.target)}
        </span>
        <span className="text-muted-foreground text-label block">{t`Open in Settings`}</span>
      </span>
      {route !== null && (
        <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
      )}
    </>
  );
  if (route === null) {
    return (
      <div data-testid={testId} className={CARD_CLASS}>
        {body}
      </div>
    );
  }
  const linkClass = cn(CARD_CLASS, "hover:bg-fill transition-colors");
  return route.to === "/$locale/settings/$section" ? (
    <Link
      to={route.to}
      params={{ locale, section: route.params.section }}
      data-testid={testId}
      className={linkClass}
    >
      {body}
    </Link>
  ) : (
    <Link to={route.to} params={{ locale }} data-testid={testId} className={linkClass}>
      {body}
    </Link>
  );
}
