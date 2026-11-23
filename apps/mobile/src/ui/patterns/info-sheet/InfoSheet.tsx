// 通用「点信息图标 → 说明文字 + Done」下沉 sheet（原 `TicketMetricInfoSheet` / `AccountSummaryInfoSheet`
// 两份逐行重复实现的合并）。触屏上的 Tooltip 等价物：点标签拉起 sheet，同段文字同时做触发点的
// accessibilityHint。复用 `SheetHeader` 出标题行（与全仓其余 sheet 同一副标题样式），不再自己拼。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { Button } from "../../primitives/button/Button";
import { SheetHeader } from "../sheet-header/SheetHeader";

export interface InfoSheetProps {
  readonly title: string;
  readonly description: ReactNode;
  readonly onClose: () => void;
  readonly titleTestID?: string;
  readonly bodyTestID?: string;
  readonly closeTestID?: string;
}

export function InfoSheet({
  title,
  description,
  onClose,
  titleTestID,
  bodyTestID,
  closeTestID,
}: InfoSheetProps) {
  const { t } = useLingui();

  return (
    <View>
      <SheetHeader title={title} titleTestID={titleTestID} />
      <View className="gap-5 px-5 pb-1">
        <Text testID={bodyTestID} className="text-body leading-[20px] text-muted-foreground">
          {description}
        </Text>
        <Button
          testID={closeTestID}
          accessibilityLabel={t`Done`}
          onPress={onClose}
          variant="primary"
          size="large"
          full
        >
          {t`Done`}
        </Button>
      </View>
    </View>
  );
}
