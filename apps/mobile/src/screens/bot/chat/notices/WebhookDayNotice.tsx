// 线程内的 webhook 系统提示（ADR-0305 §8，SIGLA-2446）：webhook Routine 今天第一次过期丢弃 / 队列满被拒 / 日量顶满时出，浮在输入栏上方、
// 不锁输入栏，跨 UTC 日自然消失。这三种都不推送（日量顶满另有一条所有者级通知），明细在该 Routine 的投递记录里。卡面同 Routine 暂停提示。
import { Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { WebhookThreadNotice } from "@sigla/routines";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { useThemeElevation } from "../../../../platform/theme/useThemeElevation";
import { Button, Card, Icon } from "../../../../ui";

export function WebhookDayNotice({
  notice,
  onOpenRoutine,
}: {
  readonly notice: WebhookThreadNotice;
  /** 去该 Routine 的设置（投递记录与重新生成地址都在那里）。 */
  readonly onOpenRoutine: (routineId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const elevation = useThemeElevation();
  const { name } = notice;
  const copy = {
    stale: {
      title: i18n._(msg({ message: `${name} skipped late signals today` })),
      body: t`Signals that arrived too late, or waited in line too long, weren’t acted on.`,
    },
    busy: {
      title: i18n._(msg({ message: `${name} turned signals away today` })),
      body: t`Signals came in faster than the routine could run, so some were refused.`,
    },
    daily_limit: {
      title: i18n._(msg({ message: `${name} hit today’s webhook limit` })),
      body: t`It refuses new signals until 00:00 UTC. If you didn’t expect this, the address may have leaked: generate a new one in the routine’s settings.`,
    },
  }[notice.kind];
  const security = notice.kind === "daily_limit";
  return (
    <Card
      testID={`bot-webhook-notice-${notice.kind}`}
      accessibilityRole="summary"
      pad="row"
      // 同 Routine 暂停提示：稿 18 不在 `RAD` 档内，取最近的 sheet 档（20）
      radius="sheet"
      className="mx-[12px] mb-2 gap-[10px]"
      style={{ boxShadow: elevation.overlay }}
    >
      <View className="flex-row items-start gap-[10px]">
        <Icon
          name={security ? "warning-outline" : "information-circle-outline"}
          size={18}
          color={security ? colors.warning : colors.foreground}
        />
        <View className="min-w-0 flex-1 gap-[2px]">
          <Text className={`text-body font-bold ${security ? "text-warning" : "text-foreground"}`}>
            {copy.title}
          </Text>
          <Text className="text-label text-muted-foreground">{copy.body}</Text>
        </View>
      </View>
      <Button
        testID={`bot-webhook-notice-open-${notice.routineId}`}
        variant="secondary"
        size="small"
        full
        onPress={() => onOpenRoutine(notice.routineId)}
      >
        {t`Deliveries`}
      </Button>
    </Card>
  );
}
