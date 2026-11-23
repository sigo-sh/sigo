import { useState } from "react";
import { Text, View } from "react-native";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { Sheet } from "../../infra/sheet/Sheet";
import { useSheet } from "../../infra/sheet/useSheet";
import { Button } from "../../primitives/button/Button";
import { DropButton } from "../../primitives/drop-button/DropButton";
import { Icon } from "../../primitives/icon/Icon";
import { Field } from "../field/Field";
import { Menu, type MenuOption } from "./Menu";

type Repeat = "daily" | "weekdays" | "weekly";

const REPEATS: readonly MenuOption<Repeat>[] = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays" },
  { value: "weekly", label: "Every week" },
];

/** 表单 menu 行的右侧读数：当前档 + ⌃⌄（纯视觉，点按由 Menu 接）。 */
function FormRowValue({ testID = "gallery-menu" }: { testID?: string }) {
  const colors = useThemeColors();
  const [value, setValue] = useState<Repeat>("weekdays");
  const label = REPEATS.find((option) => option.value === value)?.label ?? "";
  return (
    <View className="flex-row items-center justify-between">
      <Text className="text-body text-foreground">Repeat</Text>
      <Menu title="Repeat" options={REPEATS} value={value} onSelect={setValue} testID={testID}>
        <View className="flex-row items-center gap-1">
          <Text className="text-body text-text-3">{label}</Text>
          <Icon name="chevron-expand" size={14} color={colors.text3} />
        </View>
      </Menu>
    </View>
  );
}

type Range = "day" | "week" | "month";

const RANGES: readonly MenuOption<Range>[] = [
  { value: "day", label: "24h" },
  { value: "week", label: "7D" },
  { value: "month", label: "30D" },
];

/** 工具栏横排：触发件挨着 `flex-1` 兄弟（Vaults 区间同构；SIGLA-1693 曾在 iOS 26.5 宽度塌 0）。 */
function ToolbarRow() {
  const [value, setValue] = useState<Range>("month");
  const label = RANGES.find((option) => option.value === value)?.label ?? "";
  return (
    <View className="flex-row gap-2">
      <View className="min-w-0 flex-1 flex-row">
        <DropButton label="Leading, Deposited, Others" grow />
      </View>
      <Menu
        title="Snapshot range"
        options={RANGES}
        value={value}
        onSelect={setValue}
        testID="gallery-menu-toolbar"
      >
        <DropButton label={label} />
      </Menu>
    </View>
  );
}

/** sheet 里的表单：Android 上菜单的选项 sheet 叠放在表单 sheet 之上，先填的名字不随选择丢掉。 */
function FormSheetBody() {
  const [name, setName] = useState("");
  return (
    <View className="gap-4 px-4 pt-2 pb-6">
      <Field
        testID="gallery-menu-sheet-name"
        label="Name"
        value={name}
        onChangeText={setName}
        mono={false}
      />
      <FormRowValue testID="gallery-menu-in-sheet" />
    </View>
  );
}

function InSheet() {
  const sheet = useSheet();
  return (
    <>
      <Button
        variant="secondary"
        size="regular"
        testID="gallery-open-menu-sheet"
        onPress={() => void sheet.present()}
      >
        Open in sheet
      </Button>
      <Sheet controller={sheet} testID="gallery-menu-native-sheet">
        <FormSheetBody />
      </Sheet>
    </>
  );
}

export const story = defineStory({
  components: ["Menu"],
  summary:
    "pull-down 菜单：点触发件弹系统 UIMenu、当前档打勾（iOS @expo/ui SwiftUI Menu）；Android 退化成自持原生 sheet 里的 ChoiceSheet（触发件已在 sheet 里则叠放其上，父表单不丢）。选项要带说明句、或多于一屏，直接用 ChoiceSheet。",
  cases: [
    { label: "form row value", Demo: FormRowValue },
    { label: "toolbar row (next to flex-1)", Demo: ToolbarRow },
    { label: "open in sheet (form state kept)", Demo: InSheet },
  ],
});
