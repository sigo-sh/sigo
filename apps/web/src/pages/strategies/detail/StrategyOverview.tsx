// 策略页的出处行与「How it trades」（SIGLA-1881，稿 `web-strategy` @1794276884-2826）。
// - 出处：Bot 建的写「Created by <Bot>」，Bot 名即链接回到那段对话（原「Open chat」并进名字，2026-11-18 评审）；模板建的写
//   「From template · <模板>」。版本数不在这里重复，看侧栏 Versions。策略仍归所有者（ADR-0224），出处只是记录。
// - How it trades：普通用户不读代码。结构化版本列规则（SIG-210，`RulesOverview`），右上「Edit rules」进编辑页；数值是版本自己的
//   默认值（与编辑页的起点一致，运行配置可以另给）。纯代码版本照旧给一两行白话（策略描述，全文进 ⓘ）和参数现值——最近一次在最新
//   版本上回测用的值，没回测过取版本声明的默认值（同 mobile）。代码在右上角 ⋯ → View code。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Pencil } from "lucide-react";

import type { BotView } from "@sigla/bot";
import type { ParamDeclaration, RunConfig, StrategyDetail, StrategyRules } from "@sigla/strategy";
import { Panel } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { BotAvatar } from "@/platform/bot/BotAvatar";
import { InfoTip } from "@/platform/strategy/StrategyBadges";

import { RulesOverview } from "./rules/RulesOverview";

export function CreatedByStrip({
  detail,
  bots,
  templateName,
}: {
  readonly detail: StrategyDetail;
  readonly bots: ReadonlyMap<string, BotView>;
  readonly templateName: string | null;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const bot = detail.bot === null ? null : (bots.get(detail.bot.botId) ?? null);
  const content =
    detail.bot === null ? (
      templateName === null ? null : (
        <span className="truncate">
          {i18n._(msg({ message: `From template · ${ph({ name: templateName })}` }))}
        </span>
      )
    ) : bot === null ? (
      <span>{t`Created by a deleted bot`}</span>
    ) : (
      <>
        <BotAvatar avatar={bot.avatar} size={20} />
        <span className="min-w-0 truncate">
          {t`Created by`}{" "}
          <Link
            to="/$locale/bot/$botId"
            params={{ locale, botId: bot.botId }}
            title={t`Open the conversation`}
            className="text-info font-medium hover:underline"
            data-testid="strategy-open-chat"
          >
            {bot.name}
          </Link>
        </span>
      </>
    );
  if (content === null) return null;
  return (
    <div
      className="text-label text-muted-foreground flex min-w-0 items-center gap-2"
      data-testid="strategy-created-by"
    >
      {content}
    </div>
  );
}

function paramValue(
  param: ParamDeclaration,
  used: RunConfig["params"] | null,
  labels: { readonly on: string; readonly off: string },
): string {
  const value = used?.[param.title] ?? param.defval;
  if (typeof value === "boolean") return value ? labels.on : labels.off;
  return String(value);
}

export function HowItTrades({
  scriptId,
  description,
  params,
  used,
  rules,
}: {
  readonly scriptId: string;
  readonly description: string;
  readonly params: readonly ParamDeclaration[];
  /** 最近一次在这个版本上回测用的参数值；没有为 null。 */
  readonly used: RunConfig["params"] | null;
  /** 最新版本的规则视图；版本还没加载为 null。 */
  readonly rules: StrategyRules | null;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  if (rules?.kind === "rules") {
    return (
      <Panel
        data-testid="strategy-how-it-trades"
        title={
          <span className="inline-flex items-center gap-1.5">
            {t`How it trades`}
            <InfoTip
              label={t`About how it trades`}
              title={t`How it trades`}
              points={[
                ...(description === "" ? [] : [description]),
                t`Each group runs the first rule that matches, from the top.`,
                t`Edit rules to change them. Saving makes a new version.`,
              ]}
            />
          </span>
        }
        actions={
          <Button asChild variant="secondary" size="small" leftIcon={<Pencil aria-hidden="true" />}>
            <Link
              to="/$locale/strategies/$scriptId/edit"
              params={{ locale, scriptId }}
              data-testid="strategy-edit-rules"
            >
              {t`Edit rules`}
            </Link>
          </Button>
        }
      >
        <RulesOverview view={rules.view} />
      </Panel>
    );
  }
  if (description === "" && params.length === 0) return null;
  const labels = { on: t`On`, off: t({ message: "Off", context: "toggle-state" }) };
  return (
    <Panel
      data-testid="strategy-how-it-trades"
      title={
        <span className="inline-flex items-center gap-1.5">
          {t`How it trades`}
          <InfoTip
            label={t`About how it trades`}
            title={t`How it trades`}
            points={[
              ...(description === "" ? [] : [description]),
              t`Values come from your latest backtest. You change them when you run a backtest.`,
            ]}
          />
        </span>
      }
      bodyClassName="gap-4"
    >
      {description === "" ? null : <p className="text-body-lg m-0 line-clamp-2">{description}</p>}
      {params.length === 0 ? null : (
        <dl aria-label={t`Parameters`} className="m-0 grid grid-cols-3 gap-4">
          {params.map((param) => (
            <div key={param.title} className="flex min-w-0 flex-col gap-0.5">
              <dt className="text-muted-foreground text-label truncate">{param.title}</dt>
              <dd className="text-body-lg m-0 font-semibold">{paramValue(param, used, labels)}</dd>
            </div>
          ))}
        </dl>
      )}
      {rules?.kind === "code" ? (
        <span className="text-muted-foreground text-label">{t`Written as code. Ask the bot to convert it to rules to edit them here.`}</span>
      ) : null}
    </Panel>
  );
}
