// 三张模板卡（稿 `web-bot-empty`）：空态与未登录首页共用。「看示例」开静态示例对话，「启用模板」交给宿主。
import { useLingui } from "@lingui/react/macro";

import { BOT_TEMPLATES } from "@sigla/bot/shell";
import { Button } from "@sigla/uikit/ui/button";

import { BotAvatar } from "@/platform/bot/BotAvatar";

import { AVAILABLE_TEMPLATES, TEMPLATE_COPY, type AvailableTemplateKey } from "../botCopy";

export function BotTemplateGrid({
  using,
  onUse,
  onPreview,
}: {
  readonly using: boolean;
  readonly onUse: (key: AvailableTemplateKey) => void;
  readonly onPreview: (key: AvailableTemplateKey) => void;
}) {
  const { t, i18n } = useLingui();
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {AVAILABLE_TEMPLATES.map((key) => {
        const copy = TEMPLATE_COPY[key];
        const avatar = BOT_TEMPLATES.find((item) => item.key === key)?.avatar;
        return (
          <div key={key} className="bg-fill-2 rounded-container flex flex-col gap-3 p-4">
            {avatar ? <BotAvatar avatar={avatar} size={40} /> : null}
            <div className="flex flex-col gap-0.5">
              <span className="text-body font-medium">{i18n._(copy.name)}</span>
              <span className="text-muted-foreground text-label">{i18n._(copy.when)}</span>
            </div>
            <p className="text-muted-foreground text-body flex-1">{i18n._(copy.blurb)}</p>
            <div className="flex gap-2">
              <Button
                size="small"
                className="flex-1"
                data-testid={`bot-template-${key}`}
                loading={using}
                onClick={() => onUse(key)}
              >
                {t`Use template`}
              </Button>
              <Button
                size="small"
                variant="outline"
                className="flex-1"
                data-testid={`bot-template-preview-${key}`}
                onClick={() => onPreview(key)}
              >
                {t`See example`}
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
