// Vault 详情信息卡（SIGLA-1425，照设计稿 screen-vault-detail.jsx）：About · Vault Performance ·
// Your Performance · Vault Details 四页合一张 LineTabs 卡。原 Your Position 卡内容归 Your Performance，
// Capacity / Depositors 归 Vault Details；Max Drawdown 读 vaults domain 投影（`projectVault*Performance`），
// UI 不裸算。判定与格式化全走 `@sigla/vaults` 包根，本件不碰金融算术。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useHideBalances } from "@sigla/trade-settings";
import type { VaultDetail, VaultDetailRange } from "@sigla/vaults";
import { vaultDetailViewOf, vaultRangePerformanceOf } from "@sigla/vaults/shell";

import { maskBalance } from "../../../../platform/format/maskPnl";
import { trendTone } from "../../../../platform/format/signedTone";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Card, Icon, LineTabs, Row, useCopy } from "../../../../ui";

const EMPTY_VALUE = "—";

type VaultInfoTab = "about" | "performance" | "personal" | "details";

export function VaultInfoCard({
  detail,
  range,
  hasPosition,
}: {
  readonly detail: VaultDetail;
  readonly range: VaultDetailRange;
  readonly hasPosition: boolean;
}) {
  const { t } = useLingui();
  const [tab, setTab] = useState<VaultInfoTab>("about");
  return (
    <Card className="mb-3.5" testID="vault-info">
      <LineTabs
        size="sm"
        scrollable
        testID="vault-info-tabs"
        options={[
          { value: "about", label: t`About` },
          { value: "performance", label: t`Vault Performance` },
          { value: "personal", label: t`Your Performance` },
          { value: "details", label: t`Vault Details` },
        ]}
        value={tab}
        onChange={setTab}
      />
      <View className="mt-2.5">
        {tab === "about" && <VaultAbout detail={detail} />}
        {tab === "performance" && <VaultPerformanceRows detail={detail} range={range} />}
        {tab === "personal" && (
          <VaultPersonalRows detail={detail} range={range} hasPosition={hasPosition} />
        )}
        {tab === "details" && <VaultDetailRows detail={detail} />}
      </View>
    </Card>
  );
}

function CopyIcon({ copied }: { readonly copied: boolean }) {
  const colors = useThemeColors();
  return (
    <Icon
      name={copied ? "checkmark" : "copy-outline"}
      size={13}
      color={copied ? colors.primary : colors.text3}
    />
  );
}

function VaultAbout({ detail }: { readonly detail: VaultDetail }) {
  const { t } = useLingui();
  const router = useRouter();
  const { copy, isCopied } = useCopy();
  const view = vaultDetailViewOf(detail);
  const copied = isCopied(detail.leader);
  return (
    <View testID="vault-about" className="gap-3">
      <View>
        <Text className="text-label font-medium text-muted-foreground">{t`Leader`}</Text>
        <Pressable
          testID="vault-about-copy-leader"
          accessibilityRole="button"
          accessibilityLabel={copied ? t`Address copied` : t`Copy leader address`}
          onPress={() => copy(detail.leader)}
          className="mt-0.5 min-h-8 flex-row items-center gap-1.5 self-start"
        >
          <Text className="font-mono-semibold text-body text-foreground">{view.text.leader}</Text>
          <CopyIcon copied={copied} />
        </Pressable>
      </View>
      <Text className="font-normal text-body leading-5 text-foreground">
        {detail.description || t`No description provided.`}
      </Text>
      {detail.componentVaultAddresses.length > 0 && (
        <View>
          <Text className="font-normal text-body leading-5 text-foreground">
            <Trans>This vault uses the following vaults as component strategies:</Trans>
          </Text>
          {view.componentVaults.map(({ address, text }) => (
            <Pressable
              key={address}
              testID={`vault-component-${address}`}
              accessibilityRole="link"
              accessibilityLabel={address}
              onPress={() => router.navigate(`/vault/${address}`)}
              className="min-h-11 justify-center py-2"
            >
              <Text className="font-mono text-body text-primary">{text}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Text className="font-normal text-label leading-5 text-muted-foreground">
        {t`Only the leader can trade this vault's funds. Vaults can lose value — past performance does not guarantee future returns.`}
      </Text>
    </View>
  );
}

function VaultPerformanceRows({
  detail,
  range,
}: {
  readonly detail: VaultDetail;
  readonly range: VaultDetailRange;
}) {
  const { t } = useLingui();
  const [shareNoteOpen, setShareNoteOpen] = useState(false);
  // 无该档快照 → 印 `--`（「无此档数据」≠「值为零」，SIGLA-568）。
  const view = vaultDetailViewOf(detail);
  const { latestPnl: pnl, maxDrawdown, volume } = vaultRangePerformanceOf(detail, range).vault;
  return (
    <View testID="vault-performance">
      <Row
        size="sm"
        label={t`PnL`}
        value={pnl === null ? "--" : pnl.text}
        tone={pnl === null ? "neutral" : trendTone(pnl.tone)}
        testID="vault-performance-row-pnl"
      />
      <Row
        size="sm"
        label={t`APR`}
        value={view.text.apr}
        tone={trendTone(view.aprTone)}
        testID="vault-performance-row-apr"
      />
      <Row
        size="sm"
        label={t`Max Drawdown`}
        value={maxDrawdown ?? "--"}
        testID="vault-performance-row-max-drawdown"
      />
      <Row
        size="sm"
        label={t`Volume`}
        value={volume ?? "--"}
        testID="vault-performance-row-volume"
      />
      <Row
        size="sm"
        label={t`Profit share`}
        value={view.text.leaderCommission}
        infoHint={t`Show what profit share means`}
        onLabelPress={() => setShareNoteOpen((open) => !open)}
        testID="vault-performance-row-profit-share"
      />
      {shareNoteOpen && (
        <Text
          testID="vault-performance-profit-share-note"
          className="font-normal pb-1 text-label leading-[18px] text-muted-foreground"
        >
          {t`Share of profits paid to the vault leader.`}
        </Text>
      )}
    </View>
  );
}

/** Your Performance：原 Your Position 卡四项 + Max Drawdown；无持仓印 em dash，Hide balances 打码（SIGLA-1281）。 */
function VaultPersonalRows({
  detail,
  range,
  hasPosition,
}: {
  readonly detail: VaultDetail;
  readonly range: VaultDetailRange;
  readonly hasPosition: boolean;
}) {
  const { t } = useLingui();
  const hideBalances = useHideBalances();
  const view = vaultDetailViewOf(detail);
  const personal = vaultRangePerformanceOf(detail, range).personal;
  const drawdown = hasPosition ? (personal?.maxDrawdown ?? null) : null;
  const pnl = view.unrealizedPnl;
  const allTimePnl = view.allTimePnl;
  // 遮罩态落主文字色（不带方向）；无持仓印 `—` 走 neutral 弱化。
  const tone = (value: typeof pnl) =>
    hideBalances ? undefined : hasPosition ? trendTone(value.tone) : "neutral";
  return (
    <View testID="vault-personal">
      <Row
        size="sm"
        label={t`Vault equity`}
        value={hasPosition ? maskBalance(view.text.withdrawableEquity, hideBalances) : EMPTY_VALUE}
        testID="vault-personal-row-equity"
      />
      <Row
        size="sm"
        label={t`Deposited`}
        value={hasPosition ? maskBalance(view.text.yourDeposit, hideBalances) : EMPTY_VALUE}
        testID="vault-personal-row-deposited"
      />
      <Row
        size="sm"
        label={t`Unrealized PnL`}
        value={hasPosition ? maskBalance(pnl.text, hideBalances) : EMPTY_VALUE}
        tone={tone(pnl)}
        testID="vault-personal-row-pnl"
      />
      <Row
        size="sm"
        label={t`All-time PnL`}
        value={hasPosition ? maskBalance(allTimePnl.text, hideBalances) : EMPTY_VALUE}
        tone={tone(allTimePnl)}
        testID="vault-personal-row-all-time-pnl"
      />
      <Row
        size="sm"
        label={t`Max Drawdown`}
        value={drawdown === null ? EMPTY_VALUE : maskBalance(drawdown, hideBalances)}
        testID="vault-personal-row-max-drawdown"
      />
    </View>
  );
}

function VaultDetailRows({ detail }: { readonly detail: VaultDetail }) {
  const { t } = useLingui();
  const { copy, isCopied } = useCopy();
  const view = vaultDetailViewOf(detail);
  const copied = isCopied(detail.leader);
  const capacityOpen = view.canDeposit;
  return (
    <View testID="vault-details">
      <Row size="sm" label={t`Leader`} value={view.text.leader} testID="vault-details-row-leader" />
      <Row
        size="sm"
        label={t`Leader commission`}
        value={view.text.leaderCommission}
        testID="vault-details-row-commission"
      />
      <Row
        size="sm"
        label={t`Leader fraction`}
        value={view.text.leaderFraction}
        testID="vault-details-row-fraction"
      />
      <Row
        size="sm"
        label={t`Capacity`}
        value={
          capacityOpen
            ? t({ message: "Open", context: "vault-deposit-capacity" })
            : t({ message: "Closed", context: "vault-deposit-capacity" })
        }
        tone={capacityOpen ? "long" : "short"}
        sub={capacityOpen ? t`unlimited` : t`deposits disabled`}
        testID="vault-details-row-capacity"
      />
      <Row
        size="sm"
        label={t`Depositors`}
        value={view.text.depositorCount}
        testID="vault-details-row-depositors"
      />
      <Row
        size="sm"
        label={t`Max distributable`}
        value={view.text.maxDistributable}
        testID="vault-details-row-max-distributable"
      />
      <Row
        size="sm"
        label={t`Max withdrawable`}
        value={view.text.maxWithdrawable}
        testID="vault-details-row-max-withdrawable"
      />
      <Row
        size="sm"
        label={t`Vault address`}
        value={view.text.id}
        trailing={<CopyIcon copied={copied} />}
        onPress={() => copy(detail.id)}
        accessibilityLabel={t`Copy vault address`}
        testID="vault-details-copy-address"
      />
    </View>
  );
}
