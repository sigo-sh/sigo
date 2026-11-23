// 官方模板（稿 `web-strategies` Templates）：平台人工写、审过的起点，不经 AI。「Use template」= 用模板名新建策略并存成 v1，
// 然后进它的策略页。空态里同一组卡片按钮换成主按钮。2026-11-18 策略 UI 评审第 1 批：卡上不再逐张标 Official（区块标题的 ⓘ
// 讲清楚），参数换成描边徽标，不和卡片同色。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import {
  useCreateStrategy,
  useSaveStrategyVersion,
  type OfficialTemplateListing,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { pickableTemplates } from "@sigla/strategy/shell";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";

import { InfoTip } from "@/platform/strategy/StrategyBadges";

import { SectionHeading } from "../StrategyChrome";

function paramValue(param: OfficialTemplateListing["params"][number]): string {
  if (param.kind === "bool") return param.defval ? "on" : "off";
  return String(param.defval);
}

export function TemplateGrid({
  session,
  templates,
  title,
  primary,
}: {
  readonly session: StrategyOwnerSession;
  readonly templates: readonly OfficialTemplateListing[];
  readonly title: string;
  /** 空态：按钮用主色。 */
  readonly primary: boolean;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const create = useCreateStrategy(session);
  const save = useSaveStrategyVersion(session);
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const use = async (template: OfficialTemplateListing) => {
    setPending(template.id);
    setFailed(false);
    try {
      const script = await create.mutateAsync({
        name: template.name,
        description: template.description,
      });
      await save.mutateAsync({ scriptId: script.id, input: { templateId: template.id } });
      await navigate({
        to: "/$locale/strategies/$scriptId",
        params: { locale, scriptId: script.id },
      });
      setPending(null);
    } catch {
      setFailed(true);
      setPending(null);
    }
  };

  return (
    <section data-testid="strategy-templates" className="flex flex-col gap-2.5">
      <SectionHeading
        title={title}
        info={
          <InfoTip
            label={t`About templates`}
            title={t`Official templates`}
            points={[
              t`Written and reviewed by Sigla. No AI involved.`,
              t`Using one saves it as your own strategy (v1).`,
            ]}
          />
        }
      />
      <div className="grid grid-cols-3 gap-3">
        {pickableTemplates(templates).map((template) => (
          <div
            key={template.id}
            data-testid={`strategy-template-${template.id}`}
            className="bg-fill-2 rounded-container flex flex-col gap-3 p-4"
          >
            <span className="text-body-lg font-medium">{template.name}</span>
            <p className="text-muted-foreground text-body m-0 flex-1">{template.description}</p>
            <span className="flex flex-wrap gap-1">
              {template.params.map((param) => (
                <Badge key={param.title} variant="outline" className="gap-1">
                  <span className="text-muted-foreground">{param.title}</span>
                  {paramValue(param)}
                </Badge>
              ))}
            </span>
            <Button
              variant={primary ? "primary" : "outline"}
              size="small"
              aria-label={i18n._(msg({ message: `Use template ${ph({ name: template.name })}` }))}
              disabled={pending !== null}
              loading={pending === template.id}
              onClick={() => void use(template)}
            >
              {t`Use template`}
            </Button>
          </div>
        ))}
      </div>
      {failed ? (
        <p role="alert" className="text-destructive text-body m-0 text-center">
          {t`Couldn’t create the strategy. Please try again.`}
        </p>
      ) : null}
    </section>
  );
}
