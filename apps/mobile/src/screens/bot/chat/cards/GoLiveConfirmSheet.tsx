// 对话里开实盘卡的确认 sheet（2026-11-23 策略稿裁决第 1 条）：卡上点 Confirm 不再直接开实盘，先过开实盘流程确认步同一套必勾项
//（`LiveRiskAcks`），勾完点 Go live 才回答审批。摘要行与小样本提示已在卡上，这里只放和回测的口径差一句、勾选与主按钮。
// content 档，滚动区按屏高 70% 封顶（同事 aa2e92aa80 的 content 档约定）。
import { useState } from "react";
import { Text, useWindowDimensions } from "react-native";
import { useLingui } from "@lingui/react/macro";

import {
  Button,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  type SheetController,
} from "../../../../ui";
import { LiveRiskAcks } from "../../../strategies/live-start/LiveRiskAcks";

export function GoLiveConfirmSheet({
  controller,
  needsSampleAck,
  testID,
}: {
  readonly controller: SheetController<true>;
  /** 所用回测样本偏少（卡上的 `smallBacktest`）：多勾一项。 */
  readonly needsSampleAck: boolean;
  readonly testID: string;
}) {
  return (
    <Sheet controller={controller} testID={`${testID}-sheet`}>
      <GoLiveConfirmBody
        needsSampleAck={needsSampleAck}
        onConfirm={() => controller.confirm(true)}
        testID={testID}
      />
    </Sheet>
  );
}

/** sheet 的 body 每次呈现重新挂载，勾选状态随之清空。 */
function GoLiveConfirmBody({
  needsSampleAck,
  onConfirm,
  testID,
}: {
  readonly needsSampleAck: boolean;
  readonly onConfirm: () => void;
  readonly testID: string;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const [ack, setAck] = useState(false);
  const [sampleAck, setSampleAck] = useState(false);
  const confirmed = ack && (!needsSampleAck || sampleAck);
  return (
    <>
      <SheetHeader title={t`Go live`} />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[16px] px-gutter pb-[24px]"
      >
        <Text className="text-caption text-muted-foreground">
          {t`Live fills can differ from the backtest: exits trigger on the mark price, and market orders can fill only partly.`}
        </Text>
        <LiveRiskAcks
          acks={{
            ack,
            toggleAck: () => setAck((checked) => !checked),
            needsSampleAck,
            sampleAck,
            toggleSampleAck: () => setSampleAck((checked) => !checked),
          }}
        />
        <Button
          variant="primary"
          size="large"
          full
          disabled={!confirmed}
          onPress={onConfirm}
          testID={`${testID}-go-live`}
        >
          {t`Go live`}
        </Button>
      </SheetScrollView>
    </>
  );
}
