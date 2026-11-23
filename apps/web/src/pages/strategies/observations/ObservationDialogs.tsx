// 观察点库的两个弹窗（SIG-211）：
// - Update：确认把策略最新版本钉的这条观察点更新到库里最新——存成新版本，在跑的部署留在原版本，换版本仍走部署页。成功给一条
//   「Saved … as vN」；新修订让这条策略校验不过时什么都没存，弹窗里列出全部问题。
// - View code：只读代码，标题旁写修订号；改动只经 AI，所以只给 Edit with AI，不给编辑框。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useCustomObservation,
  useUpdateStrategyObservations,
  type CustomObservationListItem,
  type CustomObservationUse,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { readStrategyError } from "@sigla/strategy/shell";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Spinner } from "@sigla/uikit/ui/spinner";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { CodeLines } from "../CodeLines";
import { EditWithAi } from "./ObservationParts";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

/** 更新失败的人话：已是最新、新修订与这条策略不合（问题另在弹窗里列）、其它。 */
function updateFailure(i18n: ReturnType<typeof useLingui>["i18n"], error: unknown): string {
  switch (readStrategyError(error).code) {
    case "UP_TO_DATE":
      return i18n._(msg`This strategy already uses the latest version.`);
    case "INVALID_DEFINITION":
    case "INVALID_SCRIPT":
    case "UNKNOWN_MARKET":
      return i18n._(msg`Nothing was saved. The new version doesn’t work with this strategy.`);
    default:
      return i18n._(msg`Couldn’t save. Please try again.`);
  }
}

export function UpdateObservationDialog({
  session,
  observation,
  use,
  onClose,
}: {
  readonly session: StrategyOwnerSession;
  readonly observation: CustomObservationListItem;
  readonly use: CustomObservationUse;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const update = useUpdateStrategyObservations(session);
  const strategy = use.scriptName;
  const name = observation.name;
  const from = use.versionNumber;
  const to = use.versionNumber + 1;
  const failure = update.error === null ? null : readStrategyError(update.error);
  // 两类问题（规则定义 / 脚本）都只取消息，去重后逐条列出
  const problems =
    failure === null
      ? []
      : [
          ...new Set(
            [...failure.definitionIssues, ...failure.issues].map((problem) => problem.message),
          ),
        ];

  const save = async () => {
    const run = await submitToast({
      loading: t`Saving…`,
      run: () => update.mutateAsync({ scriptId: use.scriptId, observationIds: [observation.id] }),
      resolve: (result) => ({
        tone: "success",
        message: i18n._(
          msg({
            message: `Saved ${ph({ strategy })} as v${ph({ number: result.version.number })}`,
          }),
        ),
      }),
      resolveError: (error) => updateFailure(i18n, error),
    });
    if (run !== undefined) onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="observation-update-dialog">
        <DialogHeader>
          <DialogTitle>
            {i18n._(msg({ message: `Update ${ph({ name })} in ${ph({ strategy })}?` }))}
          </DialogTitle>
          <DialogDescription>
            {i18n._(
              msg({
                message: `Saves ${ph({ strategy })} as v${ph({ to })} with ${ph({ name })} v${ph({ revision: observation.revision })}. Running deployments stay on v${ph({ from })} until you switch them.`,
              }),
            )}
          </DialogDescription>
        </DialogHeader>
        <dl className="text-body bg-fill-3 rounded-container m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 p-3">
          <dt className="text-muted-foreground">{t`Strategy`}</dt>
          <dd className="m-0 text-right font-medium">{`v${from} → v${to}`}</dd>
          <dt className="text-muted-foreground truncate">{name}</dt>
          <dd className="m-0 text-right font-medium">{`v${use.revision} → v${observation.revision}`}</dd>
        </dl>
        {problems.length === 0 ? (
          <p className="text-muted-foreground text-label m-0">
            {i18n._(
              msg({ message: `Backtest v${ph({ to })} before you switch a deployment to it.` }),
            )}
          </p>
        ) : (
          <Alert variant="destructive" data-testid="observation-update-issues">
            <AlertTitle>{t`Nothing was saved`}</AlertTitle>
            <AlertDescription>
              <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
                {problems.map((problem) => (
                  <li key={problem}>{problem}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            variant="primary"
            loading={update.isPending}
            onClick={() => void save()}
            data-testid="observation-update-confirm"
          >
            {i18n._(msg({ message: `Save as v${ph({ to })}` }))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ObservationCodeDialog({
  session,
  observation,
  bots,
  onClose,
}: {
  readonly session: StrategyOwnerSession;
  readonly observation: CustomObservationListItem;
  readonly bots: ReadonlyMap<string, BotView>;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const detail = useCustomObservation(session, observation.id, DEMAND, observation.revision);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="xl" aria-describedby={undefined} data-testid="observation-code-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-baseline gap-2">
            {observation.name}
            <span className="text-muted-foreground text-body font-normal">
              {i18n._(msg({ message: `v${ph({ revision: observation.revision })} · read only` }))}
            </span>
          </DialogTitle>
        </DialogHeader>
        <div data-testid="observation-code" className="-mx-5 max-h-[60vh] overflow-auto">
          {detail.data !== undefined ? (
            <div role="region" aria-label={t`Observation code`}>
              <CodeLines source={detail.data.code} />
            </div>
          ) : detail.isError ? (
            <div className="flex items-center justify-between gap-2 px-5 py-4">
              <span className="text-muted-foreground text-body">{t`Couldn’t load the code.`}</span>
              <Button variant="outline" size="small" onClick={() => void detail.refetch()}>
                {t`Retry`}
              </Button>
            </div>
          ) : (
            <div className="flex justify-center py-6">
              <Spinner />
            </div>
          )}
        </div>
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground text-label">{t`Custom observations change through AI.`}</span>
          <EditWithAi name={observation.name} provenance={observation.provenance} bots={bots} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
