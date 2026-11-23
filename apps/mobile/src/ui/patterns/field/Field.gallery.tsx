import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Field, type FieldSize } from "./Field";

const SIZES: readonly FieldSize[] = ["md", "sm", "ticket", "auth"];

function SizeField({ size }: { size: FieldSize }) {
  const [value, setValue] = useState("");
  return (
    <Field
      size={size}
      label={`Size · ${size}`}
      value={value}
      onChangeText={setValue}
      inputMode="decimal"
      unit="USDC"
    />
  );
}

function Sizes() {
  return (
    <View className="gap-3">
      {SIZES.map((size) => (
        <SizeField key={size} size={size} />
      ))}
    </View>
  );
}

function Filled() {
  const [value, setValue] = useState("1250.5");
  return (
    <Field
      label="Amount"
      value={value}
      onChangeText={setValue}
      inputMode="decimal"
      unit="USDC"
      onClear={() => setValue("")}
    />
  );
}

function Attachments() {
  const [value, setValue] = useState("5");
  return (
    <Field
      size="sm"
      label="Stop loss %"
      value={value}
      onChangeText={setValue}
      inputMode="decimal"
      left={<Text className="text-body font-bold text-short">−</Text>}
      right={<Text className="text-label font-bold text-primary">Best</Text>}
    />
  );
}

function Secret() {
  const [value, setValue] = useState("");
  return <Field label="API key" value={value} onChangeText={setValue} secure mono={false} />;
}

function Email() {
  const [value, setValue] = useState("");
  return (
    <Field
      size="auth"
      label="Email"
      value={value}
      onChangeText={setValue}
      inputMode="email"
      autoCapitalize="none"
      mono={false}
    />
  );
}

function ReadOnly() {
  return <Field label="Price" value="Market" onChangeText={() => undefined} editable={false} />;
}

export const story = defineStory({
  components: ["Field"],
  summary:
    "盒式输入框（浮动 label + 单位一体），md / sm / ticket / auth 四档照稿钦定。填金额 / 价格 / 邮箱用它；即时过滤用 SearchField，只要输入本体用 Input。",
  cases: [
    { label: "size md · sm · ticket · auth (空 → label 居中)", Demo: Sizes },
    { label: "filled + onClear (label 上浮)", Demo: Filled },
    { label: "left / right 附件", Demo: Attachments },
    { label: "auth · mono={false}", Demo: Email },
    { label: "secure（眼睛切换遮显）", Demo: Secret },
    { label: "editable={false}", Demo: ReadOnly },
  ],
});
