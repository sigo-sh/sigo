// 还没有 bot（稿 `web-bot-empty`）：三张模板卡（可看示例对话，SIGLA-1952）+ 从零创建。不接模型也能直接聊（托管模型，ADR-0239 §9），
// 「先接模型」引导卡已删，自带 key 只在 Bot 设置里。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useStartTemplate, type BotOwnerSession } from "@sigla/bot";
import { TEMPLATE_INSTANTIATION_CLIENT } from "@sigla/routines/shell";
import { Button } from "@sigla/uikit/ui/button";

import type { AvailableTemplateKey } from "../botCopy";
import { useTemplateCopy } from "../useTemplateCopy";
import { BotTemplateGrid } from "./BotTemplateGrid";
import { TemplateExampleDialog } from "./TemplateExampleDialog";

export function BotEmptyState({
  session,
  onCreate,
}: {
  readonly session: BotOwnerSession;
  readonly onCreate: () => void;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const template = useStartTemplate(session, useTemplateCopy(), TEMPLATE_INSTANTIATION_CLIENT);
  const [previewing, setPreviewing] = useState<AvailableTemplateKey | null>(null);
  const open = (botId: string) =>
    void navigate({ to: "/$locale/bot/$botId", params: { locale, botId } });
  return (
    <div
      className="mx-auto flex w-full max-w-[880px] flex-col gap-8 px-6 pt-24 pb-12"
      data-testid="bot-empty"
    >
      <div className="flex flex-col items-center gap-2 text-center">
        <h1 className="text-display-sm font-semibold tracking-tight">{t`Put a bot on watch`}</h1>
        <p className="text-muted-foreground text-body max-w-[520px]">
          {t`Bots research the market, watch your account and report back on a schedule. Nothing that moves funds happens until you confirm it.`}
        </p>
      </div>
      <BotTemplateGrid
        using={template.isPending}
        onUse={(key) => template.start(key, open)}
        onPreview={setPreviewing}
      />
      {template.failure !== null ? (
        <p role="alert" className="text-destructive text-body text-center">
          {t`Couldn’t create the bot. Please try again.`}
        </p>
      ) : null}
      <div className="flex flex-col items-center gap-4">
        <Button
          variant="outline"
          size="small"
          leftIcon={<Plus />}
          data-testid="bot-empty-create"
          onClick={onCreate}
        >
          {t`Start from scratch`}
        </Button>
        <span className="text-muted-foreground text-label">
          {t`Each template comes with a routine you can change or turn off any time.`}
        </span>
      </div>
      <TemplateExampleDialog
        templateKey={previewing}
        onOpenChange={(next) => {
          if (!next) setPreviewing(null);
        }}
        using={template.isPending}
        onUse={(key) => template.start(key, open)}
      />
    </div>
  );
}
