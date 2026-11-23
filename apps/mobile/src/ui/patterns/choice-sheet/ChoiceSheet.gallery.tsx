import { useState } from "react";
import { Text } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Sheet } from "../../infra/sheet/Sheet";
import { useSheet } from "../../infra/sheet/useSheet";
import { Button } from "../../primitives/button/Button";
import { ChoiceSheet, type ChoiceOption } from "./ChoiceSheet";

type Theme = "system" | "light" | "dark";
type Tif = "gtc" | "ioc" | "alo";

const THEMES: readonly ChoiceOption<Theme>[] = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const TIFS: readonly ChoiceOption<Tif>[] = [
  { value: "gtc", label: "GTC", description: "Good til canceled: rests on the book until filled." },
  { value: "ioc", label: "IOC", description: "Immediate or cancel: unfilled part is canceled." },
  { value: "alo", label: "ALO", description: "Add liquidity only: canceled if it would take." },
];

function LabelsOnly() {
  const [value, setValue] = useState<Theme>("system");
  return (
    <ChoiceSheet
      title="Theme"
      options={THEMES}
      value={value}
      onSelect={setValue}
      testID="gallery-choice-theme"
    />
  );
}

function WithDescriptions() {
  const [value, setValue] = useState<Tif>("gtc");
  return (
    <ChoiceSheet
      title="Time in force"
      options={TIFS}
      value={value}
      onSelect={setValue}
      testID="gallery-choice-tif"
      headerRight={<Text className="text-label text-primary">Reset</Text>}
      footer="Footer: 选项列表下方的口径说明。"
    />
  );
}

/** 真 sheet 里的样子：功能自持原生 sheet（ADR-0233），选中即写值并关（偏好类容器的关闭策略）。 */
function InSheet() {
  const [value, setValue] = useState<Theme>("system");
  const sheet = useSheet<Theme>();
  return (
    <>
      <Button
        variant="secondary"
        size="regular"
        testID="gallery-open-choice-sheet"
        onPress={() => void sheet.present()}
      >
        Open in sheet
      </Button>
      <Sheet controller={sheet} testID="gallery-choice-native-sheet">
        <ChoiceSheet
          title="Theme"
          options={THEMES}
          value={value}
          onSelect={(next) => {
            setValue(next);
            sheet.confirm(next);
          }}
          testID="gallery-choice-sheet"
        />
      </Sheet>
    </>
  );
}

export const story = defineStory({
  components: ["ChoiceSheet"],
  summary:
    "单选下沉 sheet 的 body：一列选项 + 当前档打勾（Theme / Language / Size unit / TIF）。只回调不自关，关不关由容器定；多选或带图形预览的选项别用它。",
  cases: [
    { label: "labels only", Demo: LabelsOnly },
    { label: "description + headerRight + footer", Demo: WithDescriptions },
    { label: "open in sheet", Demo: InSheet },
  ],
});
