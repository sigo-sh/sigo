// Bot 模板页（SIGLA-1955，稿 `web-bot-templates`）——`/{locale}/bot/templates`，侧栏 Bots「+」菜单的 Browse templates 进入。
// 每个模板一张卡；Add 一步建好 bot（名字 / 头像 / 任务 / routine 全带上）直接进它的聊天，不弹表单。目录只放现行模板，不分类。
import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import { useStartTemplate, type BotOwnerSession } from "@sigla/bot";
import { BOT_TEMPLATES } from "@sigla/bot/shell";
import { TEMPLATE_INSTANTIATION_CLIENT } from "@sigla/routines/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { PageHeader } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { BotAvatar } from "@/platform/bot/BotAvatar";
import { useBotTab } from "@/platform/bot/useBotTab";

import { AVAILABLE_TEMPLATES, TEMPLATE_COPY, type AvailableTemplateKey } from "../botCopy";
import { useTemplateCopy } from "../useTemplateCopy";
import { BotGuestView, BotLoadingView } from "./BotTabGates";

const ADD_TEMPLATE_MESSAGE = msg({ message: "Add {name}" });

export function BotTemplatesPage() {
  const { t } = useLingui();
  const tab = useBotTab(ACTIVE_MARKET_DATA_DEMAND);
  const openLogin = useOpenLoginDialog();
  const { state, session } = tab;
  return (
    <main className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="bot-templates-page">
      <PageHeader title={t`Templates`} />
      {state.kind === "loading" ? (
        <BotLoadingView />
      ) : session === null ? (
        <BotGuestView onLogin={() => openLogin()} />
      ) : (
        <TemplateList session={session} />
      )}
    </main>
  );
}

function TemplateList({ session }: { readonly session: BotOwnerSession }) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const template = useStartTemplate(session, useTemplateCopy(), TEMPLATE_INSTANTIATION_CLIENT);
  const [pending, setPending] = useState<AvailableTemplateKey | null>(null);
  const [example, setExample] = useState<AvailableTemplateKey | null>(null);
  const add = (key: AvailableTemplateKey) => {
    setPending(key);
    template.start(
      key,
      (botId) => void navigate({ to: "/$locale/bot/$botId", params: { locale, botId } }),
    );
  };
  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6 px-6 pt-8 pb-12">
      <div className="flex flex-col gap-1.5">
        <h1 className="text-display-sm font-semibold tracking-tight">{t`Bot templates`}</h1>
        <p className="text-muted-foreground text-body-lg">
          {t`Ready-made bots. Add one and it starts working right away.`}
        </p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
        {AVAILABLE_TEMPLATES.map((key) => {
          const copy = TEMPLATE_COPY[key];
          const avatar = BOT_TEMPLATES.find((item) => item.key === key)?.avatar;
          const name = i18n._(copy.name);
          return (
            <div
              key={key}
              data-testid={`bot-template-card-${key}`}
              className="bg-fill-2 rounded-container flex flex-col gap-3 p-[18px]"
            >
              {avatar ? <BotAvatar avatar={avatar} size={48} /> : null}
              <div className="flex flex-col gap-0.5">
                <span className="text-body font-medium">{name}</span>
                <span className="text-muted-foreground text-label">{i18n._(copy.when)}</span>
              </div>
              <p className="text-muted-foreground text-body flex-1">{i18n._(copy.summary)}</p>
              <div className="flex items-center justify-between">
                <Button
                  variant="ghost"
                  size="small"
                  data-testid={`bot-template-example-${key}`}
                  onClick={() => setExample(key)}
                >
                  {t`See example`}
                </Button>
                <Button
                  size="small"
                  aria-label={i18n._(ADD_TEMPLATE_MESSAGE.id, { name }, ADD_TEMPLATE_MESSAGE)}
                  data-testid={`bot-template-add-${key}`}
                  disabled={template.isPending}
                  loading={template.isPending && pending === key}
                  onClick={() => add(key)}
                >
                  {t`Add`}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
      {template.failure !== null ? (
        <p role="alert" className="text-destructive text-body text-center">
          {t`Couldn’t create the bot. Please try again.`}
        </p>
      ) : null}
      <span className="text-muted-foreground text-label text-center">
        {t`Each comes with a routine you can change or turn off any time.`}
      </span>
      <Dialog open={example !== null} onOpenChange={(open) => !open && setExample(null)}>
        <DialogContent size="default" data-testid="bot-template-example-dialog">
          {example !== null ? (
            <DialogHeader>
              <DialogTitle>{i18n._(TEMPLATE_COPY[example].name)}</DialogTitle>
              <DialogDescription>{i18n._(TEMPLATE_COPY[example].summary)}</DialogDescription>
            </DialogHeader>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
