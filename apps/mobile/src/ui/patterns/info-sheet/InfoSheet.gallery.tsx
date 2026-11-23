import { defineStory } from "../../gallery-kit/story";
import { Sheet } from "../../infra/sheet/Sheet";
import { useSheet } from "../../infra/sheet/useSheet";
import { Button } from "../../primitives/button/Button";
import { InfoSheet } from "./InfoSheet";

const TITLE = "Liquidation price";
const DESCRIPTION =
  "If the mark price reaches this level, your position will be liquidated. It moves as your margin and the mark price change.";

function Inline() {
  return <InfoSheet title={TITLE} description={DESCRIPTION} onClose={() => undefined} />;
}

function InSheet() {
  const sheet = useSheet();
  return (
    <>
      <Button
        variant="secondary"
        size="regular"
        testID="gallery-open-info-sheet"
        onPress={() => void sheet.present()}
      >
        Open in sheet
      </Button>
      <Sheet controller={sheet} testID="gallery-info-native-sheet">
        <InfoSheet title={TITLE} description={DESCRIPTION} onClose={sheet.cancel} />
      </Sheet>
    </>
  );
}

export const story = defineStory({
  components: ["InfoSheet"],
  summary:
    "点信息图标 → 说明文字 + Done 的释义 sheet body（触屏版 tooltip）：订单票据指标 / 账户摘要指标。要用户做选择用 ChoiceSheet。",
  cases: [
    { label: "inline", Demo: Inline },
    { label: "open in sheet", Demo: InSheet },
  ],
});
