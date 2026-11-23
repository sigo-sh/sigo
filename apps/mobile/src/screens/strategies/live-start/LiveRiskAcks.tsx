// 开实盘必勾的风险确认（SIGLA-2053；所用回测样本偏少时多一项，SIGLA-2271）。开实盘流程确认步与对话里的 Go live 卡共用这一套：
// 2026-11-23 策略稿裁决第 1 条——对话卡不再一点就开实盘，先过同样的勾选。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Card, Checkbox } from "../../../ui";

export interface LiveRiskAckState {
  readonly ack: boolean;
  readonly toggleAck: () => void;
  /** 所用回测样本偏少：多一项「回测太短、参考价值有限」。 */
  readonly needsSampleAck: boolean;
  readonly sampleAck: boolean;
  readonly toggleSampleAck: () => void;
}

export function LiveRiskAcks({ acks }: { readonly acks: LiveRiskAckState }) {
  const { t } = useLingui();
  return (
    <>
      <Card pad="row" className="flex-row items-start gap-[12px]">
        <AckCheckbox
          checked={acks.ack}
          onToggle={acks.toggleAck}
          accessibilityLabel={t`I understand the risks of live trading`}
          testID="live-start-ack"
        >
          {t`I understand I can lose real money.`}
        </AckCheckbox>
      </Card>
      {acks.needsSampleAck ? (
        <Card pad="row" className="flex-row items-start gap-[12px]">
          <AckCheckbox
            checked={acks.sampleAck}
            onToggle={acks.toggleSampleAck}
            accessibilityLabel={t`I understand this backtest sample is too small to rely on`}
            testID="live-start-sample-ack"
          >
            {t`I understand this backtest sample is too small to rely on.`}
          </AckCheckbox>
        </Card>
      ) : null}
    </>
  );
}

/** 必勾的确认项：勾选框 + 一句话。 */
function AckCheckbox({
  checked,
  onToggle,
  accessibilityLabel,
  testID,
  children,
}: {
  readonly checked: boolean;
  readonly onToggle: () => void;
  readonly accessibilityLabel: string;
  readonly testID: string;
  readonly children: string;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={accessibilityLabel}
      onPress={onToggle}
      testID={testID}
      className="flex-1 flex-row items-start gap-[12px]"
    >
      <View className="pt-[1px]">
        <Checkbox checked={checked} />
      </View>
      <Text className="flex-1 text-body text-foreground">{children}</Text>
    </Pressable>
  );
}
