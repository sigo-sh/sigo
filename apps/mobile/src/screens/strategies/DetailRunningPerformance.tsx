// 策略页首块「Running performance」（SIGLA-1883，稿 `mobile-strategy`；2026-11-18 策略 UI 评审试点改版）：运行中 + 暂停中的部署
// 按模式各一行汇总（Net PnL / Return / Today，扣手续费与资金费），真钱与模拟资金不合计、只列有数据的模式（只有模拟就不给空的 Live
// 格）；下面逐个部署一行（币 · 市场 · 模式 · 状态 + 一句出处 · 迷你曲线 · 收益），已停止的列在后面供回看、不变淡。点行进部署页
//（SIGLA-1884）。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { formatDate } from "@sigla/shared-kernel";
import type { DeploymentRun, RunTotals, StrategyDetail } from "@sigla/strategy";
import { PAUSE_REASON } from "@sigla/strategy/shell";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Card, Coin, Icon, Sparkline, Stat, Tag, toneClass } from "../../ui";
import { signedPct, signedQuote, toneOf } from "./strategyFormat";

/** 权益串 → 喂图的数值（渲染几何，非金融算术；同 `BotStrategyCards` 的 `toSeries`）。 */
function toSeries(equity: readonly string[]): number[] {
  return equity.map(Number);
}

/** 一个模式的合计一行（Tag + Net PnL / Return / Today）；策略列表的汇总卡同用（2026-11-18 策略 UI 评审第 1 批）。 */
export function ModeTotals({
  mode,
  totals,
  divider = true,
  notes = [],
}: {
  readonly mode: "live" | "paper";
  readonly totals: RunTotals;
  /** 底部分隔线（卡里最后一行不画）。 */
  readonly divider?: boolean;
  /** 数字下的小字（对话里的策略摘要：刚启动还没收过一根、暂停中各一句），同一块里不另起分隔线。 */
  readonly notes?: readonly string[];
}) {
  const { t } = useLingui();
  return (
    <View className={`gap-[10px] p-[14px] ${divider ? "border-b border-hair" : ""}`}>
      <View className="flex-row">
        {mode === "live" ? <Tag tone="accent">{t`Live`}</Tag> : <Tag>{t`Paper`}</Tag>}
      </View>
      <View className="flex-row items-end gap-[10px]">
        <Stat
          label={t`Net PnL`}
          value={signedQuote(totals.netPnl)}
          size="lg"
          mono
          tone={toneOf(totals.netPnl)}
          className="min-w-0 flex-[1.5]"
        />
        <Stat
          label={t`Return`}
          value={signedPct(totals.returnPct)}
          size="md"
          mono
          tone={toneOf(totals.returnPct)}
          className="min-w-0 flex-1"
        />
        <Stat
          label={t`Today`}
          value={signedQuote(totals.todayPnl)}
          size="md"
          mono
          tone={toneOf(totals.todayPnl)}
          align="end"
          className="min-w-0 flex-1"
        />
      </View>
      {notes.length === 0 ? null : (
        <View className="gap-[2px]">
          {notes.map((note, index) => (
            // 两个部署可能同一句（都暂停、原因相同），key 带序号
            <Text key={`${String(index)}-${note}`} className="text-label text-text-3">
              {note}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

const STATUS_DOT = { running: "bg-long", paused: "bg-warning", stopped: "bg-text-3" } as const;
const STATUS_TEXT = {
  running: "text-foreground",
  paused: "text-warning",
  stopped: "text-muted-foreground",
} as const;

function RunRow({
  run,
  versionNumber,
  divider,
}: {
  readonly run: DeploymentRun;
  readonly versionNumber: number | null;
  readonly divider: boolean;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const router = useRouter();
  const { deployment } = run;
  const { config } = deployment;
  const status =
    deployment.status === "running"
      ? t`Running`
      : deployment.status === "paused"
        ? t`Paused`
        : t`Stopped`;
  // 状态词后的一句：在跑的写起始日、暂停的写原因、已停止的写停止日，末尾带版本号
  const lead =
    deployment.status === "running"
      ? i18n._(
          msg({ message: `since ${ph({ date: formatDate(deployment.startedAt, i18n.locale) })}` }),
        )
      : deployment.status === "paused"
        ? deployment.pauseReason === null
          ? null
          : i18n._(PAUSE_REASON[deployment.pauseReason])
        : formatDate(deployment.stoppedAt ?? deployment.startedAt, i18n.locale);
  const meta = [lead, versionNumber === null ? null : `v${versionNumber}`]
    .filter((part) => part !== null)
    .join(" · ");
  const tone = toneOf(run.netPnl);
  return (
    <Pressable
      testID={`strategy-run-${deployment.id}`}
      accessibilityRole="button"
      onPress={() =>
        router.push({ pathname: "/strategy-deployment", params: { id: deployment.id } })
      }
      className={`flex-row items-center gap-[10px] px-[14px] py-[12px] ${divider ? "border-b border-hair" : ""}`}
    >
      <Coin sym={config.coin} size={32} />
      <View className="min-w-0 flex-1 gap-[2px]">
        <View className="flex-row items-center gap-[6px]">
          <Text className="text-title font-semibold text-foreground">
            {`${config.coin} · ${config.interval} · ${config.leverage}×`}
          </Text>
          {deployment.mode === "live" ? <Tag tone="accent">{t`Live`}</Tag> : <Tag>{t`Paper`}</Tag>}
        </View>
        <View className="min-w-0 flex-row items-center gap-[5px]">
          <View className={`size-[6px] shrink-0 rounded-full ${STATUS_DOT[deployment.status]}`} />
          <Text numberOfLines={1} className="shrink text-label text-muted-foreground">
            <Text className={STATUS_TEXT[deployment.status]}>{status}</Text>
            {meta === "" ? null : ` ${meta}`}
          </Text>
        </View>
      </View>
      {run.curve.length < 2 ? null : (
        <Sparkline
          values={toSeries(run.curve.map((point) => point.equity))}
          color={tone === "short" ? colors.short : colors.long}
          width={56}
          height={24}
        />
      )}
      <View className="items-end gap-[2px]">
        <Text className={`font-mono-semibold text-body ${toneClass(tone)}`}>
          {signedPct(run.returnPct)}
        </Text>
        <Text className="font-mono text-label text-muted-foreground">
          {`${signedQuote(run.netPnl)} USDC`}
        </Text>
      </View>
      <Icon name="chevron-forward" size={14} color={colors.text3} />
    </Pressable>
  );
}

export function DetailRunningPerformance({ detail }: { readonly detail: StrategyDetail }) {
  const { t } = useLingui();
  const { performance, deploymentRuns, versions } = detail;
  const running = performance.live !== null || performance.paper !== null;
  const versionNumber = (versionId: string) =>
    versions.find((version) => version.id === versionId)?.number ?? null;
  return (
    <Card pad="none" className="overflow-hidden" testID="strategy-running-performance">
      {running ? (
        <>
          {performance.live === null ? null : <ModeTotals mode="live" totals={performance.live} />}
          {performance.paper === null ? null : (
            <ModeTotals mode="paper" totals={performance.paper} />
          )}
        </>
      ) : (
        <View
          className={`gap-[4px] p-[14px] ${deploymentRuns.length > 0 ? "border-b border-hair" : ""}`}
        >
          <Text className="text-body font-semibold text-foreground">{t`Not running`}</Text>
          <Text className="text-label text-muted-foreground">{t`Start paper trading to track it here.`}</Text>
        </View>
      )}
      {deploymentRuns.map((run, index) => (
        <RunRow
          key={run.deployment.id}
          run={run}
          versionNumber={versionNumber(run.deployment.versionId)}
          divider={index < deploymentRuns.length - 1}
        />
      ))}
    </Card>
  );
}
