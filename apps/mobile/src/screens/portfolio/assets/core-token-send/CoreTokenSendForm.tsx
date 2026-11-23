// Send sheet 的两屏 body（SIGLA-1067）——纯呈现，装配在 `CoreTokenSendSheet`。
//
// 表单：目的地址（空时列最近收款人）→ 账户档（只 USDC 且非统一账户）→ 金额卡（Max + 可用额）→ CTA。
// 确认：Destination Pre-Transfer Check 要求时才出现（收费 / 目的地从未在 HyperCore 发过交易），复核**真正
// 会上 wire 的**地址与量化金额、费用行（未知或零则不画）、必勾「这不是跨链提现」。
//
// 校验结论全取 `useCoreTokenSend` 的 `validateDestination` / `validateAmount`（与 web 同一套），文案逐字
// 对齐 web `CoreTokenSendDialog`；`empty` 不印错误（未填由 CTA 置灰承载）。设计稿无 Send 表单，版式沿用
// mobile 资金表单（划转 sheet / 提现地址框）的井色填充卡。
//
// 隐私：与划转 / 提现表单同口径不遮——这是用户主动发起的资金动作，额度是填写依据（Max 填进框里照样可见）。
import { Pressable, Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { AccountAbstractionMode } from "@sigla/account";
import { usesUnifiedBalance } from "@sigla/account/shell";
import type {
  CoreTokenSendAmountIssue,
  CoreTokenSendConfirmation,
  CoreTokenSendControl,
  CoreTokenSendDestinationIssue,
  CoreTokenSendLeg,
} from "@sigla/funds";
import { withThousands } from "@sigla/shared-kernel";

import { Button, Checkbox, Chip, FieldError, Input, Row, Segmented } from "../../../../ui";
import { retainValidFundingAmountInput } from "../../../funding/fundingRoutePresentation";

function destinationIssueText(
  i18n: I18n,
  issue: CoreTokenSendDestinationIssue | null,
  coin: string,
): string | null {
  switch (issue) {
    case null:
    case "empty":
      return null;
    case "invalid-address":
      return i18n._(msg`Enter a valid Hyperliquid account address`);
    case "self-transfer":
      return i18n._(msg`You cannot send to your own account`);
    case "system-address-mismatch":
      return i18n._(
        msg({
          message: `This is another token's HyperEVM system address. Sending ${ph({ coin })} there would lose it permanently.`,
        }),
      );
  }
}

function amountIssueText(i18n: I18n, issue: CoreTokenSendAmountIssue | null): string | null {
  switch (issue) {
    case null:
    case "empty":
      return null;
    case "nan":
    case "non-positive":
      return i18n._(msg`Enter an amount greater than zero`);
    case "exceeds-balance":
      return i18n._(msg`Amount exceeds your available balance`);
  }
}

/** 超出该档精度的整次编辑整体否决（同 web `useSilentDecimalGate`，不做前缀截断）。 */
function hasExcessDecimals(value: string, decimals: number): boolean {
  const fraction = value.split(".")[1];
  return fraction !== undefined && fraction.length > decimals;
}

interface CoreTokenSendFormProps {
  readonly control: CoreTokenSendControl;
  readonly coin: string;
  readonly showLegs: boolean;
  readonly accountMode: AccountAbstractionMode | undefined;
  readonly destination: string;
  readonly onDestinationChange: (next: string) => void;
  readonly amount: string;
  readonly onAmountChange: (next: string) => void;
  /** 上一次提交的失败摘要（已本地化）；无则 null。 */
  readonly errorText: string | null;
  /** 结果未确认后锁定提交（SIGLA-1398 包 A）。 */
  readonly locked: boolean;
  readonly onLegChange: (leg: CoreTokenSendLeg) => void;
  readonly onSubmit: () => void;
}

export function CoreTokenSendForm({
  control,
  coin,
  showLegs,
  accountMode,
  destination,
  onDestinationChange,
  amount,
  onAmountChange,
  errorText,
  locked,
  onLegChange,
  onSubmit,
}: CoreTokenSendFormProps) {
  const { t, i18n } = useLingui();
  const unifiedBalance = usesUnifiedBalance(accountMode);
  const destinationIssue = control.validateDestination(destination);
  const amountIssue = control.validateAmount(amount);
  // 制裁是地址的属性：换个地址就自己解除，不用关掉重开。
  const isSanctioned =
    control.sanctionedDestination !== null &&
    control.sanctionedDestination === destination.trim().toLowerCase();
  const canSubmit =
    control.isEnabled &&
    destinationIssue === null &&
    amountIssue === null &&
    !isSanctioned &&
    !locked &&
    !control.isPending;
  const destinationError = destinationIssueText(i18n, destinationIssue, coin);
  const amountError = amountIssueText(i18n, amountIssue);
  const showRecent = destination.length === 0 && control.recentDestinations.length > 0;

  return (
    <View className="gap-3.5 pb-2">
      <Text className="font-normal px-0.5 text-label leading-[18px] text-muted-foreground">
        {t`Send tokens to another account on the Hyperliquid blockchain (HyperCore).`}
      </Text>

      <View className="gap-1.5">
        <Text className="font-semibold px-1 text-label text-muted-foreground">{t`Destination address`}</Text>
        <Input
          testID="core-token-send-destination"
          accessibilityLabel={t`Destination address`}
          value={destination}
          onChangeText={onDestinationChange}
          placeholder="0x..."
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          className="rounded-card bg-fill-3 px-4 py-3.5 font-mono text-body text-foreground"
        />
        {destinationError !== null && (
          <FieldError testID="core-token-send-destination-error" className="mx-1">
            {destinationError}
          </FieldError>
        )}
        {isSanctioned && (
          <FieldError testID="core-token-send-sanctioned" className="mx-1">
            {t`This address cannot receive transfers.`}
          </FieldError>
        )}
        {showRecent && (
          <View testID="core-token-send-recent-list" className="gap-0.5 pt-1">
            <Text className="font-normal px-1 text-label text-text-3">{t`Recent recipients`}</Text>
            {control.recentDestinations.map((recent) => (
              <Pressable
                key={recent.address.toLowerCase()}
                testID={`core-token-send-recent-${recent.address}`}
                accessibilityRole="button"
                onPress={() => onDestinationChange(recent.address)}
                className="rounded-md px-1 py-2"
              >
                <Text numberOfLines={1} className="font-mono text-body text-foreground">
                  {recent.address}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>

      <View className="gap-1.5">
        <Text className="font-semibold px-1 text-label text-muted-foreground">{t`Account`}</Text>
        {showLegs ? (
          <Segmented
            testID="core-token-send-account"
            options={[
              { value: "perps", label: t`Perps Account` },
              { value: "spot", label: t`Spot Account` },
            ]}
            value={control.leg}
            onChange={(value) => {
              if (value === "perps" || value === "spot") onLegChange(value);
            }}
          />
        ) : (
          // 单档两种来由：统一账户（官方叫 Trading Account）与「模式还没读到 / 非 USDC 只走 Spot」。
          // 后者只知道走的是 Spot 腿，不能替用户断言他是统一账户。
          <Text
            testID="core-token-send-account"
            className="font-normal px-1 text-body text-foreground"
          >
            {unifiedBalance ? t`Trading Account` : t`Spot Account`}
          </Text>
        )}
      </View>

      <View className="rounded-card bg-fill-3 px-4 py-3.5">
        <View className="flex-row items-center justify-between gap-3">
          <Text className="font-normal text-body text-muted-foreground">{t`Amount`}</Text>
          <Text testID="core-token-send-available" className="font-mono text-label text-text-3">
            {i18n._(
              msg({
                message: `${ph({ available: withThousands(control.maximum.toFixed(control.asset.decimals)) })} ${ph({ coin })} available`,
              }),
            )}
          </Text>
        </View>
        <View className="mt-1.5 flex-row items-center gap-2">
          <Input
            testID="core-token-send-amount"
            accessibilityLabel={t`Amount`}
            value={amount}
            onChangeText={(next) => {
              const admitted = retainValidFundingAmountInput(next, amount);
              if (!hasExcessDecimals(admitted, control.asset.decimals)) onAmountChange(admitted);
            }}
            placeholder="0.00"
            keyboardType="decimal-pad"
            className="flex-1 p-0 text-display-sm font-bold tabular-nums text-foreground"
          />
          <Text className="font-normal text-body text-text-3">{coin}</Text>
          <Chip
            testID="core-token-send-max"
            onPress={() => onAmountChange(control.maximum.toFixed())}
          >
            {t`Max`}
          </Chip>
        </View>
        {amountError !== null && (
          <FieldError testID="core-token-send-amount-error" className="mt-2">
            {amountError}
          </FieldError>
        )}
      </View>

      {errorText !== null && (
        <FieldError testID="core-token-send-error" className="mx-1">
          {errorText}
        </FieldError>
      )}

      <Button
        testID="core-token-send-submit"
        variant="primary"
        size="large"
        full
        disabled={!canSubmit}
        onPress={() => {
          if (canSubmit) onSubmit();
        }}
      >
        {control.status === "checking"
          ? t`Checking address…`
          : control.isPending
            ? t`Sending…`
            : t({ message: "Send", context: "funds-action" })}
      </Button>
    </View>
  );
}

interface CoreTokenSendConfirmProps {
  readonly confirmation: CoreTokenSendConfirmation;
  readonly coin: string;
  readonly pending: boolean;
  /** 结果未确认后锁定提交（SIGLA-1398 包 A）。 */
  readonly locked: boolean;
  readonly errorText: string | null;
  readonly acknowledged: boolean;
  readonly onAcknowledgedChange: (acknowledged: boolean) => void;
  readonly onBack: () => void;
  readonly onConfirm: () => void;
}

export function CoreTokenSendConfirm({
  confirmation,
  coin,
  pending,
  locked,
  errorText,
  acknowledged,
  onAcknowledgedChange,
  onBack,
  onConfirm,
}: CoreTokenSendConfirmProps) {
  const { t } = useLingui();
  return (
    <View testID="core-token-send-confirm" className="gap-3.5 pb-2">
      <Text className="font-normal px-0.5 text-label leading-[18px] text-muted-foreground">
        {t`Review this transfer before signing. Transfers on HyperCore cannot be reversed.`}
      </Text>
      <View className="rounded-card bg-fill-2 px-3.5 py-1">
        <Row
          label={t({ message: "To", context: "transfer-direction" })}
          value={confirmation.destination}
          testID="core-token-send-confirm-destination"
        />
        <Row
          divider
          label={t`Amount`}
          value={`${confirmation.amount} ${coin}`}
          testID="core-token-send-confirm-amount"
        />
        {confirmation.feeUsdc !== null && (
          <Row
            divider
            label={t`Activation fee`}
            value={`${withThousands(confirmation.feeUsdc.toFixed())} USDC`}
            testID="core-token-send-confirm-fee"
          />
        )}
      </View>
      {confirmation.isNewDestination && (
        <Text
          testID="core-token-send-confirm-new"
          className="font-normal px-0.5 text-label leading-[18px] text-warning"
        >
          {t`This address has never sent a transaction on HyperCore. Double-check it before continuing.`}
        </Text>
      )}
      <Pressable
        testID="core-token-send-confirm-acknowledge"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: acknowledged }}
        onPress={() => onAcknowledgedChange(!acknowledged)}
        className="flex-row items-start gap-2.5 px-0.5"
      >
        <View className="pt-0.5">
          <Checkbox checked={acknowledged} />
        </View>
        <Text className="font-normal flex-1 text-label leading-[18px] text-foreground">
          {t`I confirm this is not a cross-chain withdrawal address. Funds sent to an exchange or bridge address will be lost.`}
        </Text>
      </Pressable>
      {errorText !== null && (
        <FieldError testID="core-token-send-error" className="mx-1">
          {errorText}
        </FieldError>
      )}
      <View className="flex-row gap-2.5">
        <View className="flex-1">
          <Button
            testID="core-token-send-confirm-back"
            variant="secondary"
            size="large"
            full
            disabled={pending}
            onPress={onBack}
          >
            {t`Back`}
          </Button>
        </View>
        <View className="flex-1">
          <Button
            testID="core-token-send-confirm-submit"
            variant="primary"
            size="large"
            full
            disabled={!acknowledged || pending || locked}
            onPress={() => {
              if (acknowledged && !pending && !locked) onConfirm();
            }}
          >
            {pending ? t`Sending…` : t`Confirm and send`}
          </Button>
        </View>
      </View>
    </View>
  );
}
