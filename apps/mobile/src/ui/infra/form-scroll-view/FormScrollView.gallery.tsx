import { useState } from "react";
import { View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Field } from "../../patterns/field/Field";
import { FormScrollView } from "./FormScrollView";

const LABELS = ["Name", "Amount", "Price", "Note", "Referral code"] as const;

function FormField({ label }: { label: string }) {
  const [value, setValue] = useState("");
  return <Field label={label} value={value} onChangeText={setValue} mono={false} />;
}

function KeyboardAware() {
  return (
    <View className="h-[240px]">
      <FormScrollView contentContainerClassName="gap-3 pb-4">
        {LABELS.map((label) => (
          <FormField key={label} label={label} />
        ))}
      </FormScrollView>
    </View>
  );
}

export const story = defineStory({
  components: ["FormScrollView"],
  summary:
    "sheet 外全屏表单的滚动容器：键盘升起时把聚焦输入滚进可视区、滚动收键盘、表单按钮一次点中。点下方输入框看避让；sheet 内表单勿用（原生 sheet 自己避让）。",
  cases: [{ label: "5 fields · h 240 (点底部输入看避让)", Demo: KeyboardAware }],
});
