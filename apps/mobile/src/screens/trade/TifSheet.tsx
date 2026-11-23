// TIF 选择 sheet body（稿 `screen-trade.jsx` L2673 "Time in Force"）——perps 与 spot 共用的**纯呈现件**：
// 三档 + 一句说明 + 打勾，行形态走 `ChoiceSheet` 单门。档位语义以 HL 官方文档为准（exchange endpoint
// "Order" 一节：ALO「will be canceled instead of immediately matching」/ IOC「will have the unfilled
// part canceled instead of resting」/ GTC「no special behavior」），说明句逐字取稿。
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint
//
// 关不关由各自容器裁决（dispatch 可能被 order-ticket 不变量拒），本件只回调。
import { useLingui } from "@lingui/react/macro";

import { ChoiceSheet, type ChoiceOption } from "../../ui";
import { TIF_LABEL, TIF_ORDER, type TifCode } from "./tifPresentation";

/** 各档说明句的 testID 后缀：档位词汇是协议大小写（`Gtc`），testID 落回全仓的 kebab 习惯。 */
const TIF_TESTID_SUFFIX: Readonly<Record<TifCode, string>> = {
  Gtc: "gtc",
  Ioc: "ioc",
  Alo: "alo",
};

export function TifSheet({
  value,
  onSelect,
  testID,
}: {
  readonly value: TifCode;
  readonly onSelect: (tif: TifCode) => void;
  /** 触发行的 testID，本 sheet 落 `${testID}-sheet` + 各档 `${testID}-gtc|alo|ioc`。 */
  readonly testID: string;
}) {
  const { t } = useLingui();
  const descriptions: Readonly<Record<TifCode, string>> = {
    Gtc: t`Good till canceled — rests on the book until filled or canceled`,
    Alo: t`Add liquidity only — post only, never takes`,
    Ioc: t`Immediate or cancel — fills what it can, cancels the rest`,
  };
  const options: ReadonlyArray<ChoiceOption<TifCode>> = TIF_ORDER.map((tif) => ({
    value: tif,
    label: TIF_LABEL[tif],
    description: descriptions[tif],
    testID: `${testID}-${TIF_TESTID_SUFFIX[tif]}`,
  }));

  // 标题复用 ConfirmSheet 同一 msgid（`Time in force`）——同一流程内两处大小写不一致比与稿的
  // 大小写偏差更刺眼；稿写的是 "Time in Force"。
  return (
    <ChoiceSheet
      title={t`Time in force`}
      testID={testID}
      options={options}
      value={value}
      onSelect={onSelect}
    />
  );
}
