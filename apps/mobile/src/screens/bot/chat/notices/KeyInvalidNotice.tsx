// 线程内自带 key 失效卡（ADR-0239 §1「不静默回落」，稿 `mobile-bot-chat` · `allowance=keyInvalid`）：浮在输入栏上方，输入栏同时锁住。
// 两个出口：「Stop using key」一键切回托管（key 保留）；「Fix key」去自带 key 页修。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { ChatInputBlock } from "@sigla/bot";
import { chatKeyNoticeCopy } from "@sigla/model-access/copy";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { useThemeElevation } from "../../../../platform/theme/useThemeElevation";
import { Button, Card, Icon } from "../../../../ui";

export function KeyInvalidNotice({
  block,
  stopping,
  failed,
  onStopUsingKey,
  onFixKey,
}: {
  readonly block: Extract<ChatInputBlock, { kind: "key" }>;
  /** 「Stop using key」请求在途。 */
  readonly stopping: boolean;
  /** 上一次「Stop using key」没切成。 */
  readonly failed: boolean;
  readonly onStopUsingKey: () => void;
  readonly onFixKey: () => void;
}) {
  const { t, i18n } = useLingui();
  const { title, body } = chatKeyNoticeCopy(i18n, block);
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  return (
    <Card
      testID="bot-key-invalid"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      pad="row"
      // 稿 18 不在 `RAD` 档内，取最近的 sheet 档（20），同额度耗尽卡
      radius="sheet"
      className="mx-[12px] mb-2 gap-[10px]"
      style={{ boxShadow: elevation.overlay }}
    >
      <View className="flex-row items-start gap-[10px]">
        <Icon name="alert-circle-outline" size={18} color={colors.short} />
        <View className="min-w-0 flex-1 gap-[2px]">
          <Text className="text-body font-bold text-short">{title}</Text>
          <Text className="text-label text-muted-foreground">
            {failed ? t`Couldn’t reach Bot. Check your connection and try again.` : body}
          </Text>
        </View>
      </View>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button
            testID="bot-key-invalid-stop"
            variant="secondary"
            size="regular"
            full
            loading={stopping}
            onPress={onStopUsingKey}
          >
            {t`Stop using key`}
          </Button>
        </View>
        <View className="flex-1">
          <Button
            testID="bot-key-invalid-fix"
            variant="primary"
            size="regular"
            full
            onPress={onFixKey}
          >
            {t`Fix key`}
          </Button>
        </View>
      </View>
    </Card>
  );
}
