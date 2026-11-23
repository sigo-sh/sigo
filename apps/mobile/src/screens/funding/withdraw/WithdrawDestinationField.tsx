// 内嵌钱包在 Arbitrum route 上填写的提现目的地址（ADR-0160）——输入框 + 校验 / 自身 master 警示 / 制裁闸反馈。
// 只呈现：结论全部来自 `useWithdrawDestinationEntry`（即 `@sigla/funds` 的读模型），本组件不另立规则。
import { Text, View } from "react-native";
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { WithdrawDestinationEntry, WithdrawDestinationIssue } from "@sigla/funds";

import { Button, Field, FieldError } from "../../../ui";

interface Props {
  readonly entry: WithdrawDestinationEntry;
  readonly chainLabel: string;
}

// `empty` 不印错误（未填由 CTA 置灰 + 框上说明承载）；其余每种拦截各一句。
function destinationIssueText(i18n: I18n, issue: WithdrawDestinationIssue | null): string | null {
  switch (issue) {
    case null:
    case "empty":
      return null;
    case "invalid-format":
      return i18n._(
        msg`Enter a valid address (0x followed by 40 hex characters). Check for typos.`,
      );
    case "zero-address":
      return i18n._(msg`This is the zero address. Funds sent here are lost.`);
    case "hypercore-system-address":
      return i18n._(
        msg`This is a Hyperliquid system address, not a wallet. Funds sent here are lost.`,
      );
    case "bridge-contract":
      return i18n._(msg`This is a bridge contract, not a wallet. Funds sent here are lost.`);
    case "usdc-contract":
      return i18n._(msg`This is the USDC token contract, not a wallet. Funds sent here are lost.`);
    case "own-master":
      return i18n._(
        msg`Withdrawing to yourself is not allowed because it would automatically trigger a deposit. Please enter a different address.`,
      );
  }
}

export function WithdrawDestinationField({ entry, chainLabel }: Props) {
  const { t, i18n } = useLingui();
  const issueText = destinationIssueText(i18n, entry.issue);
  const status = entry.screening.status;

  return (
    <View className="gap-1.5">
      <Text className="font-semibold px-1 text-caption text-text-3">
        {i18n._(msg({ message: `Destination address on ${ph({ chainLabel })}` }))}
      </Text>
      <Field
        size="sm"
        label="0x…"
        testID="withdraw-destination-input"
        accessibilityLabel={t`Destination address`}
        value={entry.value}
        onChangeText={entry.setValue}
        autoCapitalize="none"
        autoCorrect={false}
      />
      {issueText === null ? (
        entry.issue === "empty" && (
          <Text className="font-normal px-1 text-label leading-4 text-muted-foreground">
            {i18n._(
              msg({
                message: `Enter the wallet address that should receive the funds on ${ph({ chainLabel })}.`,
              }),
            )}
          </Text>
        )
      ) : (
        <FieldError testID="withdraw-destination-error" className="mx-1">
          {issueText}
        </FieldError>
      )}
      {status === "checking" && (
        <Text
          testID="withdraw-destination-checking"
          className="font-normal px-1 text-label text-muted-foreground"
        >
          {t`Checking address…`}
        </Text>
      )}
      {status === "sanctioned" && (
        <FieldError testID="withdraw-destination-sanctioned" className="mx-1">
          {t`This address can't receive withdrawals.`}
        </FieldError>
      )}
      {status === "unavailable" && (
        <View className="gap-1.5">
          <FieldError testID="withdraw-destination-unavailable" className="mx-1">
            {t`We couldn't verify this address right now, so it can't be used yet. Try again.`}
          </FieldError>
          <Button
            testID="withdraw-destination-recheck"
            variant="secondary"
            size="regular"
            onPress={entry.screening.recheck}
          >
            {t`Retry`}
          </Button>
        </View>
      )}
    </View>
  );
}
