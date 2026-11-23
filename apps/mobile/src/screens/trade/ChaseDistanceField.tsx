// 「最大追价距离」输入（SIGLA-494）——开关 + 数值 + USDC/% 单位 + 边界价预览 + 错误位。
// 校验与换算全在共享内核：本组件只负责把 `ChaseBoundaryDraft` 的读写接到原生控件上。
//
// 同一块 UI 在下单面与平仓 sheet 两处出现。`bindsOrderFormFocus`：只有下单面把输入框接进下单表单的
// 提交拦截 focus（`useOrderFormFieldFocus`），平仓 sheet 不属于那张表单。
import { Pressable, Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { ChaseBoundaryDraft } from "@sigla/perps";
import type { ChaseDistanceUnit } from "@sigla/trading-kernel";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { FieldError, Icon, Input, RAD, Toggle } from "../../ui";
import { useOrderFormFieldFocus } from "./orderFormFocus";

/** 已格式化的边界价预览；`label` 由共享 `projectChaseBoundaryPreview` 裁决，壳不按 side 自行派生。 */
export interface ChaseBoundaryPreviewText {
  readonly label: "maxBid" | "minAsk";
  readonly price: string;
}

const UNIT_LABEL: Record<ChaseDistanceUnit, string> = { percent: "%", absolute: "USDC" };

export function ChaseDistanceField({
  controller,
  preview,
  error,
  testIDPrefix,
  bindsOrderFormFocus = true,
}: {
  readonly controller: ChaseBoundaryDraft;
  readonly preview: ChaseBoundaryPreviewText | null;
  readonly error?: string | undefined;
  readonly testIDPrefix: string;
  /** 是否把输入框接进下单表单的提交拦截 focus（下单面是，平仓 sheet 不是）。 */
  readonly bindsOrderFormFocus?: boolean;
}) {
  const colors = useThemeColors();
  const { t } = useLingui();
  const distanceInputRef = useOrderFormFieldFocus("chaseDistance");
  const otherUnit: ChaseDistanceUnit = controller.unit === "percent" ? "absolute" : "percent";

  return (
    <View className="gap-2">
      {/* 标题行只放「标签 + 开关」：下单面板只有半个屏宽，把边界预览也塞进这一行会把开关挤出
          面板外（实测）。预览另起一行贴在输入框下方，右对齐，读起来仍是「这个距离折出来的价」。 */}
      <View className="flex-row items-center justify-between gap-2 px-0.5">
        <Text className="shrink text-label font-medium text-muted-foreground">
          <Trans>Maximum chase distance</Trans>
        </Text>
        <Toggle
          testID={`${testIDPrefix}-toggle`}
          on={controller.enabled}
          onChange={controller.setEnabled}
          accessibilityLabel={t`Maximum chase distance`}
        />
      </View>

      {controller.enabled && (
        <>
          {/* chase 行：高 44，输入外壳 fixed `RAD.xl`（ADR-0203）。 */}
          <View
            className="flex-row items-center gap-2 bg-fill-2 px-2"
            style={{ height: 44, borderRadius: RAD.xl }}
          >
            <View className="flex-1">
              <Input
                testID={`${testIDPrefix}-input`}
                accessibilityLabel={t`Chase distance`}
                value={controller.value}
                onChangeText={controller.setValue}
                inputRef={bindsOrderFormFocus ? distanceInputRef : undefined}
                placeholder="0"
                inputMode="decimal"
                className="p-0 text-center text-body font-bold tabular-nums text-foreground"
              />
            </View>
            <Pressable
              testID={`${testIDPrefix}-unit`}
              disabled={!controller.canChangeUnit}
              onPress={() => controller.setUnit(otherUnit)}
              className="flex-row items-center gap-1 rounded-sm bg-fill-3 px-2.5 py-1.5"
            >
              <Text className="text-caption font-bold text-muted-foreground">
                {UNIT_LABEL[controller.unit]}
              </Text>
              <Icon name="swap-horizontal" size={11} color={colors.mutedForeground} />
            </Pressable>
          </View>
          {preview !== null && (
            <Text
              testID={`${testIDPrefix}-preview`}
              className="px-0.5 text-right text-label font-semibold tabular-nums text-text-3"
            >
              {preview.label === "maxBid" ? <Trans>Max Bid</Trans> : <Trans>Min Ask</Trans>}{" "}
              {preview.price}
            </Text>
          )}
          {error !== undefined && controller.value !== "" && (
            <FieldError testID={`${testIDPrefix}-error`}>{error}</FieldError>
          )}
        </>
      )}
    </View>
  );
}
