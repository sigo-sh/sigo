// Models 页顶部的两种告警（稿 `mobile-bot-models` · hostedExhausted / watchInvalid / outOfCredit）。
import { Linking, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { KeyFailure } from "@sigla/agent-tooling";
import type { ModelUsageView } from "@sigla/bot";
import { hostedUsageCard } from "@sigla/bot/shell";
import { keyFailureNoticeCopy } from "@sigla/model-access/copy";
import { providerDisplayName, providerTopUpUrl } from "@sigla/model-access/shell";

import { Button, Callout } from "../../../ui";
import { useResetTime } from "../allowanceCopy";

/** 托管额度用完：说明何时恢复，并指向下面的自带 key。 */
export function UsageExhaustedNotice({ usage }: { readonly usage: ModelUsageView }) {
  const { t } = useLingui();
  const resetTime = useResetTime();
  const card = hostedUsageCard(usage, new Date());
  if (card.tone !== "exhausted") return null;
  const time = resetTime(card.resetsAt);
  return (
    <Callout
      testID="bot-models-exhausted"
      tone="warning"
      size="md"
      title={t`Today’s usage limit is used up`}
    >
      <Trans>
        Bots reply again after it resets at {time}. Add your own API key to keep going now.
      </Trans>
    </Callout>
  );
}

/** 一把 key 失效：点名服务商和暂停范围，不静默回落（文案在内核，两壳逐字相同）。 */
export function KeyFailureNotice({
  failure,
  failures,
  onReplace,
}: {
  readonly failure: KeyFailure;
  readonly failures: readonly KeyFailure[];
  readonly onReplace: () => void;
}) {
  const { t, i18n } = useLingui();
  const { title, body } = keyFailureNoticeCopy(i18n, failure, failures);
  const name = providerDisplayName(failure.provider, failure.endpointName);
  // 自定义端点没有已知的充值页：只留文案，不给按钮
  const topUpUrl =
    failure.provider === "custom" ? null : providerTopUpUrl(failure.provider, failure.region);
  const invalid = failure.reason === "invalid_key";
  return (
    <View className="gap-2">
      <Callout
        testID={invalid ? "bot-models-key-invalid" : "bot-models-out-of-credit"}
        tone="warning"
        size="md"
        alert
        title={title}
      >
        {body}
      </Callout>
      {invalid ? (
        <Button testID="bot-models-alert-replace" variant="primary" full onPress={onReplace}>
          {t`Replace key`}
        </Button>
      ) : topUpUrl === null ? null : (
        <Button
          testID="bot-models-alert-top-up"
          variant="primary"
          full
          rightIcon="open-outline"
          onPress={() => void Linking.openURL(topUpUrl)}
        >
          {i18n._(msg({ message: `Top up with ${ph({ name })}` }))}
        </Button>
      )}
    </View>
  );
}
