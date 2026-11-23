// 未登录的 Bot 首页（SIGLA-1952，ADR-0239 §9 懒登录）：照常给输入框、建议问题与三个模板的示例对话，不发任何 bot 请求。
// 点发送 / 启用模板时才弹登录：登录成功把意图记进 `pendingBotIntent`，会话就绪后由已登录首页补执行（草稿自动发出）；
// 取消登录什么都不记，草稿留在输入框。
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";

import { useGuestDraft, type PendingBotIntent } from "@sigla/bot";
import { setGuestDraft, setPendingBotIntent } from "@sigla/bot/shell";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";

import type { AvailableTemplateKey } from "../botCopy";
import { BotHomeComposer } from "./BotHomeComposer";
import { BotTemplateGrid } from "./BotTemplateGrid";
import { TemplateExampleDialog } from "./TemplateExampleDialog";

export function BotGuestHome() {
  const { t } = useLingui();
  const openLogin = useOpenLoginDialog();
  const text = useGuestDraft();
  const [previewing, setPreviewing] = useState<AvailableTemplateKey | null>(null);
  const loginThen = (intent: PendingBotIntent) => openLogin(() => setPendingBotIntent(intent));

  return (
    <div
      className="mx-auto flex w-full max-w-[880px] flex-col gap-7 px-6 pt-28 pb-12"
      data-testid="bot-guest"
    >
      <div className="mx-auto flex w-full max-w-[720px] flex-col gap-7">
        <div className="flex flex-col items-center gap-2 text-center">
          <h1 className="text-display-sm font-semibold tracking-tight">
            {t`What should your bots look into?`}
          </h1>
          <p className="text-muted-foreground text-body max-w-[520px]">
            {t`A teammate that watches markets, checks your risk and reports back. Ask anything — you’ll log in when you send.`}
          </p>
        </div>
        <BotHomeComposer
          text={text}
          onTextChange={setGuestDraft}
          onSend={() => loginThen({ kind: "send", text: text.trim() })}
          canSend
        />
      </div>

      <section className="mt-5 flex flex-col gap-3" data-testid="bot-guest-templates">
        <h2 className="text-body px-1 font-medium">{t`See what a bot can do`}</h2>
        <BotTemplateGrid
          using={false}
          onUse={(templateKey) => loginThen({ kind: "template", templateKey })}
          onPreview={setPreviewing}
        />
      </section>

      <TemplateExampleDialog
        templateKey={previewing}
        onOpenChange={(next) => {
          if (!next) setPreviewing(null);
        }}
        using={false}
        onUse={(templateKey) => {
          setPreviewing(null);
          loginThen({ kind: "template", templateKey });
        }}
      />
    </div>
  );
}
