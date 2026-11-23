// 后台命令结束唤起的输入消息（SIGLA-2256，ADR-0277 §6）：不是用户本人发言，按「你的电脑」来源展示——哪条命令、跑完还是被停了；
// 给模型看的那段英文提示不显示（bot 的回报紧随其后）。SIG-247 抽出为独立卡片，统一界面按卡片插槽渲染。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { DesktopCommandInputMetadata } from "@sigla/bot";

export function DesktopCommandInput({
  input,
}: {
  readonly input: DesktopCommandInputMetadata | null;
}) {
  const { t, i18n } = useLingui();
  const code = String(input?.exitCode ?? 0);
  const headline =
    input === null
      ? t`A background command on your computer ended.`
      : input.state === "exited"
        ? i18n._(
            msg({
              message: `A background command on your computer finished with exit code ${ph({ code })}.`,
            }),
          )
        : t`A background command on your computer was stopped.`;
  return (
    <div className="flex" data-kind="desktop_command">
      <div className="bg-fill-2/60 rounded-surface flex max-w-[80%] flex-col gap-1.5 px-3.5 py-2.5">
        <span className="bg-fill-2 text-muted-foreground rounded-control text-caption w-fit px-1.5 leading-4">
          {t({ message: "Your computer", context: "bot-run-source" })}
        </span>
        <span className="text-muted-foreground text-body-lg leading-6">{headline}</span>
        {input !== null && (
          <span className="text-muted-foreground text-label font-mono break-all">
            {input.summary}
          </span>
        )}
      </div>
    </div>
  );
}
