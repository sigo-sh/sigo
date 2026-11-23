import { Text } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Button } from "../../primitives/button/Button";
import { BottomActionBar } from "./BottomActionBar";

function SplitTwo() {
  return (
    <BottomActionBar>
      <Button variant="buy" size="large">
        Buy / Long
      </Button>
      <Button variant="sell" size="large">
        Sell / Short
      </Button>
    </BottomActionBar>
  );
}

function SplitDisabled() {
  return (
    <BottomActionBar>
      <Button variant="secondary" size="large" disabled>
        Withdraw
      </Button>
      <Button size="large">Deposit</Button>
    </BottomActionBar>
  );
}

function StackSingle() {
  return (
    <BottomActionBar variant="stack">
      <Button variant="primary" size="large" full>
        Continue
      </Button>
    </BottomActionBar>
  );
}

function StackPrimarySecondary() {
  return (
    <BottomActionBar variant="stack">
      <Button variant="ghost" size="large" full>
        Add another backup
      </Button>
      <Button variant="primary" size="large" full>
        Continue
      </Button>
    </BottomActionBar>
  );
}

function StackWithNote() {
  return (
    <BottomActionBar variant="stack">
      <Button variant="secondary" size="large" full disabled>
        Add account
      </Button>
      <Text className="text-center text-label text-text-3">Account limit reached</Text>
    </BottomActionBar>
  );
}

export const story = defineStory({
  components: ["BottomActionBar"],
  summary:
    "屏底吸附操作栏：hairline 顶边 + home indicator 安全区。整屏表单 / 详情页的主动作放这里，排在 flex 列末尾（不悬浮）；两个并列动作用 split（等分），单主按钮或主次叠放用 stack。sheet 内底部按钮由 sheet 宿主管安全区，别套它。",
  cases: [
    { label: "split · two actions", Demo: SplitTwo },
    { label: "split · one disabled", Demo: SplitDisabled },
    { label: "stack · single", Demo: StackSingle },
    { label: "stack · primary + secondary", Demo: StackPrimarySecondary },
    { label: "stack · with note", Demo: StackWithNote },
  ],
});
