// 功能自持原生 sheet（ADR-0233）的最小示例：父表单含输入，再叠放子选择器；选完回到父表单、输入保留；
// `await present()` 拿结果。长列表档配 SheetFlashList。故事自己声明 sheet——没有全局宿主可抢。
import { useState } from "react";
import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { ChoiceSheet } from "../../patterns/choice-sheet/ChoiceSheet";
import { Field } from "../../patterns/field/Field";
import { SheetHeader } from "../../patterns/sheet-header/SheetHeader";
import { Button } from "../../primitives/button/Button";
import { Row } from "../../primitives/row/Row";
import { Sheet } from "./Sheet";
import { SheetFlashList } from "./SheetFlashList";
import { SheetScrollView } from "./SheetScrollView";
import { useSheet } from "./useSheet";

const COINS = [
  { value: "BTC", label: "BTC" },
  { value: "ETH", label: "ETH" },
  { value: "SOL", label: "SOL" },
] as const;
type Coin = (typeof COINS)[number]["value"];

interface Order {
  readonly coin: Coin;
  readonly size: string;
}

function FormWithChildPicker() {
  const form = useSheet<Order>();
  const picker = useSheet<Coin>();
  const [coin, setCoin] = useState<Coin>("BTC");
  const [size, setSize] = useState("");
  const [last, setLast] = useState("—");

  const openForm = async () => {
    const outcome = await form.present();
    setLast(
      outcome.status === "confirmed"
        ? `${outcome.value.size || "0"} ${outcome.value.coin}`
        : outcome.status,
    );
  };

  return (
    <View className="gap-3">
      <Text className="text-label text-text-3" testID="gallery-sheet-result">
        Result: {last}
      </Text>
      <Button
        variant="secondary"
        size="regular"
        testID="gallery-sheet-open-form"
        onPress={() => void openForm()}
      >
        Open form sheet
      </Button>
      <Sheet controller={form} surface="grouped" testID="gallery-sheet-form">
        <SheetHeader
          title="Order draft"
          cancel={{ label: "Cancel", onPress: form.cancel, testID: "gallery-sheet-cancel" }}
          done={{
            label: "Done",
            onPress: () => form.confirm({ coin, size }),
            testID: "gallery-sheet-done",
          }}
        />
        <SheetScrollView contentContainerClassName="gap-3 px-5 pt-2">
          <Field
            label="Size"
            value={size}
            onChangeText={setSize}
            inputMode="decimal"
            testID="gallery-sheet-size"
          />
          <Row
            label="Coin"
            value={coin}
            mono={false}
            chevron
            onPress={() => void picker.present()}
            testID="gallery-sheet-coin"
          />
        </SheetScrollView>
        {/* 子选择器声明在父 body 内 ⇒ 叠放在父表单之上，返回后父表单的输入原样保留 */}
        <Sheet controller={picker} testID="gallery-sheet-picker">
          <ChoiceSheet
            title="Coin"
            options={COINS}
            value={coin}
            onSelect={(next) => {
              setCoin(next);
              picker.confirm(next);
            }}
            testID="gallery-sheet-coin-choice"
          />
        </Sheet>
      </Sheet>
    </View>
  );
}

const ITEMS = Array.from({ length: 200 }, (_, index) => `Market ${index + 1}`);

function LongList() {
  const list = useSheet<string>();
  return (
    <>
      <Button
        variant="secondary"
        size="regular"
        testID="gallery-sheet-open-list"
        onPress={() => void list.present()}
      >
        Open long list
      </Button>
      <Sheet controller={list} size="large" testID="gallery-sheet-list">
        <SheetHeader title="SheetFlashList · large" />
        <SheetFlashList
          data={ITEMS}
          keyExtractor={(item) => item}
          renderItem={({ item }) => <Row label={item} onPress={() => list.confirm(item)} divider />}
        />
      </Sheet>
    </>
  );
}

export const story = defineStory({
  components: ["Sheet", "SheetScrollView", "SheetFlashList"],
  summary:
    '功能自持原生 sheet：功能内 useSheet + 就地 <Sheet>，await present() 得结果（恰好一次）。父 body 内的 Sheet 叠放；短内容 / 表单用 SheetScrollView，长列表配 size="large" + SheetFlashList。',
  cases: [
    { label: "form + stacked child picker", Demo: FormWithChildPicker },
    { label: "long list (large)", Demo: LongList },
  ],
});
