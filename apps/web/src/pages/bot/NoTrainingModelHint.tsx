// 授予行提示（ADR-0299 §5 第 4 条，SIGLA-2397）：这个连接的内容只发给不训练数据的模型，而所有者自带 key 的对话模型不是——授予照常
// 能存，但 bot 用不上它的 tool。给出可选项：换成 Sigla 托管模型，或 Claude / OpenAI / OpenRouter 的模型（都在模型设置里切）。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

export function NoTrainingModelHint({ testId }: { readonly testId?: string }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <span className="text-label text-warning leading-4" data-testid={testId}>
      {t`Needs a model that doesn't train on your data.`}{" "}
      <span className="text-muted-foreground">
        {t`Your current model can't use this connection. Switch to Sigla's hosted model, or a Claude, OpenAI or OpenRouter model.`}
      </span>{" "}
      <Link
        to="/$locale/bot/settings"
        params={{ locale }}
        hash="models"
        className="text-foreground underline"
      >
        {t`Model settings`}
      </Link>
    </span>
  );
}
