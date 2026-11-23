// 启动模拟部署弹窗（SIGLA-1882，稿 `web-strategy` 的 dialog=deploy @1794276884-2826；2026-11-18 策略 UI 评审改版：标题与主按钮
// 统一叫「Start paper trading」，字段走 uikit filled Select / InputGroup，不放 ⓘ，说明写在字段下一行）：策略页「Paper trade」与对话里
// 回测卡的「Paper trade」（SIGLA-2189）拉起。
// 版本与运行配置两个下拉（默认 = 最新版本 + 最近一次回测用的那份，同 mobile；回测卡拉起时 = 那次回测的版本与运行配置）→ 模拟
// 初始资金（默认 10,000 USDC）→ 可选回撤上限
//（留空 = 不设）→ 底部两行：下一根收盘起交易 + 占用名额、实盘只在手机上开。名额满了 Start 置灰。启动时用历史预热（同步跑完才回），
// 预热出错留在弹窗里给出位置；成功后进部署页。实盘入口在 M2 开放前不露（spec §11.9）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import { ACTIVE_MARKET_DATA_DEMAND, formatDateTime, safeBN } from "@sigla/shared-kernel";
import {
  useStartDeployment,
  useStrategyQuota,
  type BacktestRecord,
  type RunConfig,
  type StrategyDetail,
  type StrategyOwnerSession,
} from "@sigla/strategy";
import { nextCandleCloseOf, readStrategyError, RUN_CONFIG_OPTIONS } from "@sigla/strategy/shell";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@sigla/uikit/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import { lifecycleFailure } from "./strategyCopy";
import { marketLabel } from "./strategyDisplay";

const DECIMAL = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

interface ConfigOption {
  readonly id: string;
  readonly config: RunConfig;
}

export function StartDeploymentDialog({
  session,
  detail,
  backtests,
  preferred,
  onClose,
}: {
  readonly session: StrategyOwnerSession;
  readonly detail: StrategyDetail;
  /** 回测历史，新的在前（「From your HH:MM backtest」）。 */
  readonly backtests: readonly BacktestRecord[];
  /** 照这次回测开：默认选它的版本与运行配置（对话里回测卡的 Paper trade）。缺省 = 最新版本 + 最近一次回测。 */
  readonly preferred?: BacktestRecord;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const start = useStartDeployment(session);
  const quota = useStrategyQuota(session, ACTIVE_MARKET_DATA_DEMAND);
  const [openedAt] = useState(() => Date.now());
  const seed = preferred ?? backtests[0] ?? null;
  // 运行配置选项：已存的运行配置，外加默认那次回测用的那份（回测按内容复用运行配置，详情没刷新时也选得到）
  const options: readonly ConfigOption[] = [
    ...(seed !== null && !detail.runConfigs.some((stored) => stored.id === seed.runConfigId)
      ? [{ id: seed.runConfigId, config: seed.config }]
      : []),
    ...[...detail.runConfigs].reverse(),
  ];
  const newestFirst = [...detail.versions].reverse();
  const [versionId, setVersionId] = useState(preferred?.versionId ?? newestFirst[0]?.id ?? "");
  const [configId, setConfigId] = useState(seed?.runConfigId ?? options[0]?.id ?? "");
  const [capital, setCapital] = useState(RUN_CONFIG_OPTIONS.defaultInitialCapital);
  const [cap, setCap] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const selected = options.find((option) => option.id === configId) ?? null;
  const nextClose = nextCandleCloseOf(selected?.config.interval ?? null, openedAt);
  const fromBacktest =
    [...(preferred === undefined ? [] : [preferred]), ...backtests].find(
      (record) => record.runConfigId === configId,
    ) ?? null;
  const slots = quota.data?.deployments;
  const full = slots !== undefined && slots.active >= slots.limit;
  const capitalError =
    DECIMAL.test(capital) && safeBN(capital).gt(0) ? null : t`Enter an amount above 0`;
  const capError =
    cap === "" || (DECIMAL.test(cap) && safeBN(cap).gt(0) && safeBN(cap).lte(100))
      ? null
      : t`Enter a percentage between 0 and 100`;
  const canStart =
    selected !== null && versionId !== "" && !full && capitalError === null && capError === null;

  const submit = () => {
    if (!canStart) return;
    setFailure(null);
    void start
      .mutateAsync({
        versionId,
        runConfigId: selected.id,
        capital,
        ...(cap === "" ? {} : { maxDrawdownPct: cap }),
      })
      .then((deployment) => {
        onClose();
        void navigate({
          to: "/$locale/strategies/$scriptId/deployments/$deploymentId",
          params: { locale, scriptId: deployment.scriptId, deploymentId: deployment.id },
        });
      })
      .catch((error: unknown) => setFailure(lifecycleFailure(i18n, readStrategyError(error))));
  };

  // 何时开始 + 占几个名额，并成一句（说明写在弹窗底部，不放 ⓘ）
  const startsLine = [
    selected === null || nextClose === null
      ? null
      : i18n._(
          msg({
            message: `Starts at the next ${ph({ interval: selected.config.interval })} close, ${ph({ time: new Date(nextClose).toISOString().slice(11, 16) })} UTC.`,
          }),
        ),
    // 名额满时上面已有横幅，不再说「占用 1 个」，免得自相矛盾（同 mobile）
    slots === undefined || full
      ? null
      : i18n._(msg({ message: `Uses 1 of your ${ph({ limit: slots.limit })} deployment slots.` })),
  ].filter((part) => part !== null);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="strategy-start-dialog">
        <DialogHeader>
          <DialogTitle>{t`Start paper trading`}</DialogTitle>
          <DialogDescription>{t`Simulated money on live Hyperliquid prices. No real orders.`}</DialogDescription>
        </DialogHeader>
        {full ? (
          <Alert variant="destructive">
            <AlertTitle>
              {i18n._(
                msg({ message: `All ${ph({ limit: slots.limit })} active slots are in use` }),
              )}
            </AlertTitle>
            <AlertDescription>{t`Stop one to start another.`}</AlertDescription>
          </Alert>
        ) : null}
        <FieldGroup>
          {options.length === 0 ? (
            <Alert>
              <AlertDescription>{t`Run a backtest first to pick the market and leverage.`}</AlertDescription>
            </Alert>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="grid grid-cols-[136px_minmax(0,1fr)] gap-3">
                <Field>
                  <FieldLabel htmlFor="deploy-version">{t`Version`}</FieldLabel>
                  <Select value={versionId} onValueChange={setVersionId}>
                    <SelectTrigger
                      id="deploy-version"
                      variant="filled"
                      className="rounded-control h-9"
                      data-testid="strategy-start-version"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {newestFirst.map((version, index) => (
                          <SelectItem key={version.id} value={version.id}>
                            {index === 0
                              ? i18n._(
                                  msg({ message: `v${ph({ number: version.number })} · Current` }),
                                )
                              : `v${version.number}`}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="deploy-config">{t`Setup`}</FieldLabel>
                  <Select value={configId} onValueChange={setConfigId}>
                    <SelectTrigger
                      id="deploy-config"
                      variant="filled"
                      className="rounded-control h-9"
                      data-testid="strategy-start-config"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {options.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {marketLabel(option.config)}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <FieldDescription>
                {fromBacktest === null
                  ? t`Not backtested yet`
                  : i18n._(
                      msg({
                        message: `Uses the parameters from your ${ph({ when: formatDateTime(fromBacktest.createdAt, i18n.locale) })} backtest.`,
                      }),
                    )}
              </FieldDescription>
            </div>
          )}
          <Field data-invalid={capitalError !== null}>
            <FieldLabel htmlFor="deploy-capital">{t`Initial capital`}</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="deploy-capital"
                inputMode="decimal"
                value={capital}
                onChange={(event) => setCapital(event.target.value)}
                aria-invalid={capitalError !== null}
                data-testid="strategy-start-capital"
              />
              <InputGroupAddon align="inline-end">{"USDC"}</InputGroupAddon>
            </InputGroup>
            {capitalError === null ? null : <FieldError>{capitalError}</FieldError>}
          </Field>
          <Field data-invalid={capError !== null}>
            <FieldLabel htmlFor="deploy-cap">{t`Drawdown cap · Optional`}</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="deploy-cap"
                inputMode="decimal"
                placeholder={t`No cap`}
                value={cap}
                onChange={(event) => setCap(event.target.value)}
                aria-invalid={capError !== null}
                data-testid="strategy-start-cap"
              />
              <InputGroupAddon align="inline-end">{"%"}</InputGroupAddon>
            </InputGroup>
            {capError === null ? (
              <FieldDescription>{t`Past this drop from its peak, it closes the position and stops.`}</FieldDescription>
            ) : (
              <FieldError>{capError}</FieldError>
            )}
          </Field>
        </FieldGroup>
        <div className="text-label text-muted-foreground border-overlay-border flex flex-col gap-1 border-t pt-3">
          {startsLine.length === 0 ? null : <span>{startsLine.join(" ")}</span>}
          <span>{t`To trade real funds, go live from your phone.`}</span>
        </div>
        {failure === null ? null : (
          <Alert variant="destructive" data-testid="strategy-start-failure">
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            variant="primary"
            disabled={!canStart}
            loading={start.isPending}
            onClick={submit}
            data-testid="strategy-start-confirm"
          >
            {t`Start paper trading`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
