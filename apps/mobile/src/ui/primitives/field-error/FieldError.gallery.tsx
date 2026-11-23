import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Field } from "../../patterns/field/Field";
import { FieldError } from "./FieldError";

const noop = () => undefined;

function Alone() {
  return <FieldError testID="gallery-field-error">Insufficient balance</FieldError>;
}

function UnderField() {
  return (
    <View>
      <Field testID="gallery-field-error-input" label="Amount" value="1200" onChangeText={noop} />
      <FieldError className="mt-2">Amount exceeds the maximum</FieldError>
    </View>
  );
}

function Sizes() {
  return (
    <View className="gap-3">
      <FieldError size="sm">sm · Enter a valid TWAP trigger price</FieldError>
      <FieldError>md · Exceeds available balance</FieldError>
      <FieldError size="lg">lg · Couldn’t save your backup status.</FieldError>
    </View>
  );
}

function Centered() {
  return (
    <FieldError size="sm" centered>
      Order value must be at least $10
    </FieldError>
  );
}

function MultiLine() {
  return (
    <FieldError>
      Withdrawals are disabled for a lockup period after each deposit. You can withdraw after Oct
      24, 2026 09:30.
    </FieldError>
  );
}

export const story = defineStory({
  components: ["FieldError"],
  summary:
    "输入框下 / 提交钮上的一行红字：字段校验原因、提交失败摘要、阻断提交的说明。字号按表单密度选 sm（票据）/ md（sheet，默认）/ lg（全屏钱包表单），贴整宽按钮时 centered。带底色的提示框不用它；写失败要附技术原因的走 PresentationErrorText；可重试的读失败用 StatePanel。间距用 className 的外边距给。",
  cases: [
    { label: "alone", Demo: Alone },
    { label: "under Field", Demo: UnderField },
    { label: "size · sm · md · lg", Demo: Sizes },
    { label: "centered", Demo: Centered },
    { label: "multi-line", Demo: MultiLine },
  ],
});
