// Perps ⇄ Spot 划转 sheet body（SIGLA-886，ADR-0147 决策 2）——纯呈现，数据装配在 `InternalTransferSheet`。
//
// 版式对照设计稿 screen-transfer.jsx 的 internal 段：From / To 两张账户卡（中间换向钮）→ 金额卡
// （25% / 50% / Max）→ 划转后两侧余额 → 注记 → CTA。行为与 web `InternalTransferForm` 对齐：默认
// Perps → Spot、换向清空金额、校验 / 预览全走 `@sigla/funds`（壳零金融派生）。
//
// 稿 summary 的「Fee: Free / Est. arrival: Instant」HL 文档未写明（usdClassTransfer 条目只说
// 「transfer USDC from spot wallet to perp wallet and vice versa」），与 web 同口径刻意不画。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import type {
  InternalTransferAmountIssue,
  InternalTransferBalances,
  InternalTransferDirection,
} from "@sigla/funds";
import { internalTransferForm } from "@sigla/funds/shell";
import { formatCapacityQuote } from "@sigla/shared-kernel";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Button, capsuleShape, Card, FieldError, hitSlopFor, Icon, Row } from "../../../ui";
import { FundingAmountField } from "../FundingAmountField";

interface Props {
  /** Perps = 可提 withdrawable，Spot = USDC 可用 available（与 web 同口径）。 */
  readonly balances: InternalTransferBalances;
  readonly pending: boolean;
  /** 结果未确认后锁定提交（SIGLA-1398 包 A）。 */
  readonly locked?: boolean;
  /** 上一次提交的失败原因（已本地化 / HL 原文）；无则 null。 */
  readonly errorText: string | null;
  readonly onSubmit: (vars: {
    readonly amountUsdc: string;
    readonly direction: InternalTransferDirection;
  }) => void;
}

/** 两侧余额与划转后余额都是「还能动用多少」的容量口径：走 FLOOR 门，与金额卡可用额同一个数。 */
// 40×40 圆形换向键（capsule），命中区四周补到 44（ADR-0203 决策 5）
const FLIP_SHAPE = { ...capsuleShape(40), width: 40 };

function usdcText(value: BigNumber): string {
  return `${formatCapacityQuote(value)} USDC`;
}

function ctaLabel(
  i18n: I18n,
  issue: InternalTransferAmountIssue | null,
  pending: boolean,
  amount: string,
): string {
  if (pending) return i18n._(msg`Submitting transfer…`);
  switch (issue) {
    case "empty":
    case "nan":
      return i18n._(msg`Enter an amount`);
    case "non-positive":
      return i18n._(msg`Amount must be greater than zero`);
    case "exceeds-balance":
      return i18n._(msg`Insufficient balance`);
    case null:
      return i18n._(msg({ message: `Transfer ${ph({ amount })} USDC` }));
  }
}

function AccountCard({
  side,
  label,
  balance,
  testID,
}: {
  readonly side: string;
  readonly label: string;
  readonly balance: string;
  readonly testID: string;
}) {
  return (
    <Card testID={testID} pad="md" className="flex-1 items-center">
      <Text className="font-normal text-label text-muted-foreground">{side}</Text>
      <Text className="mt-0.5 text-body font-bold text-foreground">{label}</Text>
      <Text className="mt-0.5 font-mono text-label text-muted-foreground">{balance}</Text>
    </Card>
  );
}

export function InternalTransferForm({
  balances,
  pending,
  locked = false,
  errorText,
  onSubmit,
}: Props) {
  const colors = useThemeColors();
  const { t, i18n } = useLingui();
  const [direction, setDirection] = useState<InternalTransferDirection>("perps-to-spot");
  const [amount, setAmount] = useState("");

  const trimmedAmount = amount.trim();
  const { available, issue, after, decimals } = internalTransferForm({
    amount: trimmedAmount,
    direction,
    balances,
  });
  const canSubmit = issue === null && !pending && !locked;

  const perps = { label: t`Perps`, balance: usdcText(balances.perps) };
  const spot = { label: t`Spot`, balance: usdcText(balances.spot) };
  const [from, to] = direction === "perps-to-spot" ? [perps, spot] : [spot, perps];

  const flip = () => {
    setDirection(direction === "perps-to-spot" ? "spot-to-perps" : "perps-to-spot");
    setAmount("");
  };

  return (
    <View className="gap-3.5">
      <View className="flex-row items-center gap-2.5">
        <AccountCard side={t`From`} {...from} testID="internal-transfer-from" />
        <Pressable
          testID="internal-transfer-flip"
          accessibilityRole="button"
          accessibilityLabel={t`Switch direction`}
          disabled={pending}
          onPress={flip}
          className="items-center justify-center bg-fill-2"
          hitSlop={hitSlopFor(40)}
          style={FLIP_SHAPE}
        >
          <Icon name="swap-horizontal" size={17} color={colors.primary} />
        </Pressable>
        <AccountCard
          side={t({ message: "To", context: "transfer-direction" })}
          {...to}
          testID="internal-transfer-to"
        />
      </View>

      <FundingAmountField
        asset="USDC"
        value={amount}
        onChange={setAmount}
        capacity={available}
        decimals={decimals}
        errorText={issue === "exceeds-balance" ? t`Exceeds available balance` : null}
        testID="internal-transfer-amount"
      />

      <View className="gap-2 py-1">
        <Row
          size="xs"
          label={t`Perps balance after`}
          value={usdcText(after.perps)}
          testID="internal-transfer-perps-after"
        />
        <Row
          size="xs"
          label={t`Spot balance after`}
          value={usdcText(after.spot)}
          testID="internal-transfer-spot-after"
        />
      </View>

      <Text className="font-normal px-0.5 text-label leading-[18px] text-muted-foreground">
        {direction === "perps-to-spot"
          ? t`Moving USDC out of Perps lowers the collateral backing your cross positions.`
          : t`USDC moved into Perps can be used as cross margin.`}
      </Text>

      {errorText !== null && <FieldError testID="internal-transfer-error">{errorText}</FieldError>}

      <Button
        testID="internal-transfer-submit"
        variant="primary"
        size="large"
        full
        disabled={!canSubmit}
        onPress={() => {
          if (canSubmit) onSubmit({ amountUsdc: trimmedAmount, direction });
        }}
      >
        {ctaLabel(i18n, issue, pending, trimmedAmount)}
      </Button>
    </View>
  );
}
