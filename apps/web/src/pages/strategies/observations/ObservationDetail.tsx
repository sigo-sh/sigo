// 观察点库右侧详情（SIG-211）：白话说明（主内容，不放代码）+ Gives / Reads / Latest + 谁存的；右上 Edit with AI 与 ⋯ → View code。
// Used by：哪些策略的哪一版在用、各钉着哪个修订；策略最新版本落后的行 orange「New version」+ Update，点了确认「存成新版本」。
// 只跑在旧版本上的部署不在这里更新（要先更新出新版本，再去部署页换版本）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Code2, MoreHorizontal } from "lucide-react";

import { useBots } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND, formatDate } from "@sigla/shared-kernel";
import type {
  CustomObservationListItem,
  CustomObservationUse,
  StrategyOwnerSession,
} from "@sigla/strategy";
import {
  canUpdateObservationUse,
  givesLabel,
  observationStrategyCount,
  readsLabel,
  savedByLabel,
  usageLine,
} from "@sigla/strategy/shell";
import { ListRow, Panel } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

import { ObservationCodeDialog, UpdateObservationDialog } from "./ObservationDialogs";
import { EditWithAi, StrategyCount } from "./ObservationParts";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground text-label">{label}</dt>
      <dd className="text-body-lg m-0 truncate font-semibold">{value}</dd>
    </div>
  );
}

export function ObservationDetail({
  session,
  item,
}: {
  readonly session: StrategyOwnerSession;
  readonly item: CustomObservationListItem;
}) {
  const { t, i18n } = useLingui();
  const bots = useBots(session, DEMAND);
  const botsById = new Map((bots.data ?? []).map((bot) => [bot.botId, bot]));
  const [updating, setUpdating] = useState<CustomObservationUse | null>(null);
  const [viewingCode, setViewingCode] = useState(false);
  const label = savedByLabel(item.provenance, (botId) => botsById.get(botId)?.name ?? null);
  const savedBy =
    "bot" in label
      ? i18n._(msg({ message: `Saved by ${ph({ name: label.bot })}` }))
      : i18n._(label);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel
        title={item.name}
        data-testid="observation-detail"
        actions={
          <>
            <EditWithAi
              name={item.name}
              provenance={item.provenance}
              bots={botsById}
              size="small"
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="small" iconOnly aria-label={t`More`} title={t`More`}>
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    onSelect={() => setViewingCode(true)}
                    data-testid="observation-view-code"
                  >
                    <Code2 aria-hidden="true" />
                    {t`View code`}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-body-lg m-0">{item.description}</p>
          <dl className="m-0 grid grid-cols-3 gap-4">
            <Fact label={t`Gives`} value={givesLabel(i18n, item.output)} />
            <Fact label={t`Reads`} value={readsLabel(i18n, item.reads)} />
            <Fact label={t`Latest`} value={`v${item.revision}`} />
          </dl>
          <span className="text-muted-foreground text-label">
            {`v${item.revision} · ${savedBy} · ${formatDate(item.updatedAt, i18n.locale)}`}
          </span>
        </div>
      </Panel>
      <UsedByPanel item={item} onUpdate={setUpdating} />
      {updating === null ? null : (
        <UpdateObservationDialog
          session={session}
          observation={item}
          use={updating}
          onClose={() => setUpdating(null)}
        />
      )}
      {viewingCode ? (
        <ObservationCodeDialog
          session={session}
          observation={item}
          bots={botsById}
          onClose={() => setViewingCode(false)}
        />
      ) : null}
    </div>
  );
}

function UsedByPanel({
  item,
  onUpdate,
}: {
  readonly item: CustomObservationListItem;
  readonly onUpdate: (use: CustomObservationUse) => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Panel
      flush
      title={t`Used by`}
      actions={<StrategyCount count={observationStrategyCount(item)} />}
      data-testid="observation-used-by"
    >
      {item.usedBy.length === 0 ? (
        <p className="text-muted-foreground text-body m-0 px-3.5 py-3">{t`No strategy uses it yet.`}</p>
      ) : (
        <div className="flex flex-col gap-0.5 p-1">
          {item.usedBy.map((use) => {
            const updatable = canUpdateObservationUse(use);
            return (
              <div key={use.versionId} className="flex items-center gap-2 pr-2">
                <ListRow
                  asChild
                  className="min-w-0 flex-1"
                  title={use.scriptName}
                  description={usageLine(i18n, use)}
                  trailing={
                    use.behind ? (
                      <Badge color="orange">{t`New version`}</Badge>
                    ) : (
                      <Badge
                        variant="secondary"
                        className="text-muted-foreground border-transparent"
                      >
                        {t`Latest`}
                      </Badge>
                    )
                  }
                >
                  <Link
                    to="/$locale/strategies/$scriptId"
                    params={{ locale, scriptId: use.scriptId }}
                    data-testid="observation-used-by-row"
                  />
                </ListRow>
                {updatable ? (
                  <Button
                    variant="secondary"
                    size="small"
                    onClick={() => onUpdate(use)}
                    aria-label={i18n._(
                      msg({
                        message: `Update ${ph({ strategy: use.scriptName })} to ${ph({ observation: item.name })} v${ph({ revision: item.revision })}`,
                      }),
                    )}
                    data-testid="observation-update"
                  >
                    {t`Update`}
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}
