// Bot 设置页的「Skills」入口（ADR-0307 §11，紧跟连接）：一行说明 + 进「技能」库页。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import { Button } from "@sigla/uikit/ui/button";

import { SettingsSection } from "@/pages/bot/settings/SettingsSection";

export function SkillsEntrySection() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <SettingsSection title={t`Skills`} testId="bot-settings-skills">
      <div className="flex items-center justify-between gap-3">
        <span className="text-muted-foreground text-body leading-5">
          {t`Methods your bots read and follow when a task matches what a skill is for.`}
        </span>
        <Button variant="outline" size="small" asChild>
          <Link to="/$locale/bot/skills" params={{ locale }} data-testid="bot-settings-skills-link">
            {t`Manage`}
          </Link>
        </Button>
      </div>
    </SettingsSection>
  );
}
