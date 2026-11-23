// 部署页的各块（SIGLA-1884，钉稿 `mobile-deployment`；2026-11-18 策略 UI 评审第 1 批）：头部（模式 · 状态 / 市场一行 / 出处一行）→
// 权益 + 收益 + 自峰值回撤对上限 → 权益曲线 → Performance（`PerformanceSection`）→ 持仓 → 版本 / 静音 / 照此开实盘 → 手续费与资金费。
// 分组标题用 kit SectionTitle（`SectionHeader`）；出处（谁发起的）并进头部，不再单占一行。
// 数字都是 strategy 侧算好的十进制串（`deploymentStandingOf` / `DeploymentPerformance` / `DeploymentAccount`），这里只格式化。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import { formatDate, formatOfficialQuote, withThousands } from "@sigla/shared-kernel";
import type { Deployment, DeploymentAccount, EquityPoint } from "@sigla/strategy";
import { deploymentStandingOf } from "@sigla/strategy/shell";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { AreaCurve, Card, Row, SettingsRow, Tag, Toggle, toneClass } from "../../../ui";
import { pctOrDash, signedQuote, toneOf } from "../strategyFormat";
import { SectionHeader } from "../StrategyInfo";

/** 权益曲线喂图前降到至多这么多点（只要形状）。 */
const CURVE_POINTS = 120;

/** 权益串 → 喂图的数值（渲染几何，非金融算术；同 `BotStrategyCards` 的 `toSeries`）。 */
function toSeries(points: readonly EquityPoint[]): number[] {
  if (points.length <= CURVE_POINTS) return points.map((point) => Number(point.equity));
  const step = (points.length - 1) / (CURVE_POINTS - 1);
  return Array.from({ length: CURVE_POINTS }, (_, slot) =>
    Number(points[Math.round(slot * step)]?.equity ?? "0"),
  );
}

const STATUS_DOT = { running: "bg-long", paused: "bg-warning", stopped: "bg-text-3" } as const;
const STATUS_TEXT = {
  running: "text-foreground",
  paused: "text-warning",
  stopped: "text-muted-foreground",
} as const;

/**
 * 页头：模式徽标 + 圆点 + 状态字；市场一行（币 · 周期 · 杠杆）；出处一行（版本 · 启动日 · 谁发起），发起它的 Bot 名可点进那段对话
 *（原「Started by」行并进这里）。说明串一行至多两段。
 */
export function DeploymentHeading({
  deployment,
  versionNumber,
  bots,
  onOpenBot,
}: {
  readonly deployment: Deployment;
  readonly versionNumber: number | null;
  readonly bots: ReadonlyMap<string, BotView>;
  readonly onOpenBot: (botId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const { config, provenance } = deployment;
  const status =
    deployment.status === "running"
      ? t`Running`
      : deployment.status === "paused"
        ? t`Paused`
        : t`Stopped`;
  const started = formatDate(deployment.startedAt, i18n.locale);
  const lead =
    versionNumber === null
      ? i18n._(msg({ message: `Started ${ph({ started })}` }))
      : i18n._(msg({ message: `v${ph({ version: versionNumber })} · started ${ph({ started })}` }));
  const bot = provenance?.kind === "bot" ? (bots.get(provenance.botId) ?? null) : null;
  return (
    <View className="gap-[4px]" testID="deployment-heading">
      <View className="flex-row items-center gap-[8px]">
        {deployment.mode === "live" ? <Tag tone="accent">{t`Live`}</Tag> : <Tag>{t`Paper`}</Tag>}
        <View className="flex-row items-center gap-[5px]">
          <View className={`size-[6px] rounded-full ${STATUS_DOT[deployment.status]}`} />
          <Text className={`text-label font-semibold ${STATUS_TEXT[deployment.status]}`}>
            {status}
          </Text>
        </View>
      </View>
      <Text className="text-body text-muted-foreground">
        {`${config.coin} · ${config.interval} · ${config.leverage}×`}
      </Text>
      <Text className="text-label text-text-3" testID="deployment-provenance">
        {provenance === null ? (
          lead
        ) : provenance.kind === "user" ? (
          <Trans>{lead} by you</Trans>
        ) : bot === null ? (
          <Trans>{lead} by a deleted bot</Trans>
        ) : (
          <Trans>
            {lead} by{" "}
            <Text
              accessibilityRole="link"
              accessibilityLabel={i18n._(
                msg({ message: `Started by ${ph({ name: bot.name })}. Open the conversation` }),
              )}
              onPress={() => onOpenBot(bot.botId)}
              className="font-semibold text-info"
              testID="deployment-started-by"
            >
              {bot.name}
            </Text>
          </Trans>
        )}
      </Text>
    </View>
  );
}

export function EquityHero({
  deployment,
  account,
}: {
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
}) {
  const { t, i18n } = useLingui();
  const standing = deploymentStandingOf({
    initialCapital: deployment.config.initialCapital,
    equity: account.equity,
    peakEquity: deployment.peakEquity,
    maxDrawdownPct: deployment.maxDrawdownPct,
  });
  const cap = deployment.maxDrawdownPct;
  // 回撤条：占上限的比例截到 0–100（跳空越过上限时满格）；渲染几何
  const fill = standing.capUsedPct === null ? 0 : Math.min(100, Number(standing.capUsedPct));
  const hitCap = deployment.stopReason === "drawdown";
  return (
    <Card pad="md" testID="deployment-hero">
      <View className="gap-[10px]">
        <View className="gap-[2px]">
          <Text className="text-label text-muted-foreground">
            {deployment.status === "stopped" ? t`Final equity` : t`Equity`}
          </Text>
          <Text className="font-mono-bold text-display-sm text-foreground">
            {`${formatOfficialQuote(account.equity)} USDC`}
          </Text>
          {/* 2026-11-23 策略稿裁决 #3（方案 A）：页顶只放现状，Return 只在 Performance */}
          <Text className="text-label text-text-3">
            {i18n._(
              msg({
                message: `From ${ph({ capital: formatOfficialQuote(deployment.config.initialCapital) })} USDC`,
              }),
            )}
          </Text>
        </View>
        <View className="gap-[6px]">
          <View className="flex-row items-baseline justify-between">
            <Text className="text-label text-muted-foreground">{t`Drawdown from peak`}</Text>
            <Text
              className={`font-mono-semibold text-label ${hitCap ? toneClass("short") : "text-foreground"}`}
            >
              {cap === null
                ? pctOrDash(standing.drawdownPct)
                : i18n._(
                    msg({
                      message: `${ph({ drawdown: pctOrDash(standing.drawdownPct) })} of ${ph({ cap: pctOrDash(cap) })} cap`,
                    }),
                  )}
            </Text>
          </View>
          {cap === null ? null : (
            <View
              accessibilityRole="progressbar"
              accessibilityLabel={i18n._(
                msg({
                  message: `Drawdown ${ph({ drawdown: pctOrDash(standing.drawdownPct) })} of ${ph({ cap: pctOrDash(cap) })} cap`,
                }),
              )}
              className="h-[4px] overflow-hidden rounded-full bg-fill-2"
            >
              <View
                className={`h-full rounded-full ${hitCap ? "bg-short" : fill >= 75 ? "bg-warning" : "bg-text-3"}`}
                style={{ width: `${fill}%` }}
              />
            </View>
          )}
        </View>
      </View>
    </Card>
  );
}

export function EquityCurveCard({
  deployment,
  curve,
}: {
  readonly deployment: Deployment;
  readonly curve: readonly EquityPoint[] | undefined;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const started = formatDate(deployment.startedAt, i18n.locale);
  const end =
    deployment.stoppedAt === null ? t`Now` : formatDate(deployment.stoppedAt, i18n.locale);
  const series = curve === undefined ? [] : toSeries(curve);
  const first = series[0] ?? 0;
  const last = series.at(-1) ?? 0;
  return (
    <View>
      <SectionHeader
        title={t`Equity`}
        trailing={
          <Text className="text-label text-text-3">
            {i18n._(msg({ message: `Since ${ph({ started })}` }))}
          </Text>
        }
      />
      <Card pad="md" testID="deployment-equity-curve">
        {series.length < 2 ? (
          <Text className="py-[16px] text-center text-body text-muted-foreground">
            {t`The curve starts after the first close.`}
          </Text>
        ) : (
          <AreaCurve
            values={series}
            color={last < first ? colors.short : colors.long}
            height={96}
          />
        )}
        <View className="mt-[6px] flex-row justify-between">
          <Text className="text-caption text-text-3">{started}</Text>
          <Text className="text-caption text-text-3">{end}</Text>
        </View>
      </Card>
    </View>
  );
}

export function PositionCard({
  deployment,
  account,
}: {
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
}) {
  const { t, i18n } = useLingui();
  const { position } = account;
  const lev = i18n._(msg({ message: `${ph({ leverage: deployment.config.leverage })}× isolated` }));
  return (
    <View>
      <SectionHeader
        title={t`Position`}
        trailing={
          position === null ? null : (
            <View className="flex-row gap-[6px]">
              <Tag tone={position.direction === "long" ? "up" : "down"}>
                {position.direction === "long" ? t`Long` : t`Short`}
              </Tag>
              <Tag>{lev}</Tag>
            </View>
          )
        }
      />
      <Card pad="none" className="overflow-hidden" testID="deployment-position">
        {position === null ? (
          <Text className="px-[14px] py-[14px] text-body text-muted-foreground">{t`No open position.`}</Text>
        ) : (
          <>
            <Row
              label={t`Size`}
              value={withThousands(position.size)}
              sub={deployment.config.coin}
              size="sm"
              mono
              inset
            />
            <Row
              label={t`Entry price`}
              value={formatOfficialQuote(position.entryPrice)}
              size="sm"
              mono
              inset
              divider
            />
            <Row
              label={t`Last close`}
              value={formatOfficialQuote(deployment.lastClose)}
              size="sm"
              mono
              inset
              divider
            />
            <Row
              label={t`Unrealized PnL`}
              value={signedQuote(position.unrealizedPnl)}
              sub="USDC"
              tone={toneOf(position.unrealizedPnl)}
              size="sm"
              mono
              inset
              divider
            />
          </>
        )}
        {deployment.pauseReason === "drift" ? (
          <Text className="px-[14px] pb-[12px] text-label text-warning">
            {t`Recorded by this deployment, not Hyperliquid`}
          </Text>
        ) : null}
      </Card>
    </View>
  );
}

/** 版本（换版本 sheet）/ 静音 / 照此开实盘（只模拟）；谁发起的写在页头出处行。 */
export function RunInfoCard({
  deployment,
  versionNumber,
  onSwitchVersion,
  onMute,
  muting,
  onGoLive,
}: {
  readonly deployment: Deployment;
  readonly versionNumber: number | null;
  readonly onSwitchVersion: () => void;
  readonly onMute: (muted: boolean) => void;
  readonly muting: boolean;
  /** 照此开实盘（SIGLA-2053）：部署页只在模拟部署、且服务端实盘开关打开时给，给了卡底多一行。 */
  readonly onGoLive?: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const active = deployment.status !== "stopped";
  const versionLabel =
    versionNumber === null ? "—" : i18n._(msg({ message: `v${ph({ version: versionNumber })}` }));
  return (
    <Card pad="none" className="mt-[24px] overflow-hidden" testID="deployment-run-info">
      {active ? (
        <>
          <SettingsRow
            label={t`Version`}
            value={versionLabel}
            chevron
            onPress={onSwitchVersion}
            testID="deployment-version"
          />
          <SettingsRow
            label={t`Mute notifications`}
            sub={t`Pauses and stops always notify`}
            control={
              <Toggle
                on={deployment.muted}
                onChange={onMute}
                disabled={muting}
                accessibilityLabel={t`Mute notifications`}
              />
            }
            last={onGoLive === undefined}
          />
        </>
      ) : (
        <SettingsRow label={t`Version`} value={versionLabel} last={onGoLive === undefined} />
      )}
      {onGoLive === undefined ? null : (
        <SettingsRow
          label={t`Go live with this setup`}
          sub={t`Same version and setup`}
          chevron
          onPress={onGoLive}
          last
          testID="deployment-go-live"
        />
      )}
    </Card>
  );
}

export function CostsCard({
  deployment,
  account,
}: {
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
}) {
  const { t } = useLingui();
  const live = deployment.mode === "live";
  return (
    <View>
      <SectionHeader title={live ? t`Fees and funding` : t`Fees and funding (simulated)`} />
      <Card pad="none" className="overflow-hidden" testID="deployment-costs">
        <Row
          label={t`Hyperliquid fees`}
          value={formatOfficialQuote(account.fees.hl)}
          size="sm"
          mono
          inset
        />
        <Row
          label={t`Builder fee`}
          value={formatOfficialQuote(account.fees.builder)}
          size="sm"
          mono
          inset
          divider
        />
        <Row
          label={t`Funding`}
          value={signedQuote(account.funding)}
          tone={toneOf(account.funding)}
          size="sm"
          mono
          inset
          divider
        />
      </Card>
    </View>
  );
}
