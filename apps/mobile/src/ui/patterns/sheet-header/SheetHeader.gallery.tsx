import { Text, View } from "react-native";

import { defineStory } from "../../gallery-kit/story";
import { Tag } from "../../primitives/tag/Tag";
import { SheetHeader } from "./SheetHeader";

function TitleOnly() {
  return <SheetHeader title="Size unit" />;
}

function CloseOff() {
  return <SheetHeader title="Pick one" close={false} />;
}

function WithRight() {
  return (
    <SheetHeader
      title="Number formatting"
      right={<Text className="text-label text-primary">Reset</Text>}
    />
  );
}

function WithBack() {
  return (
    <View>
      <SheetHeader title="Continue with email" onBack={() => undefined} />
    </View>
  );
}

function NavBar() {
  return (
    <SheetHeader
      title="Edit routine"
      cancel={{ label: "Cancel", onPress: () => undefined }}
      done={{ label: "Done", onPress: () => undefined }}
    />
  );
}

function NavBarDisabled() {
  return (
    <SheetHeader
      title="New routine"
      cancel={{ label: "Cancel", onPress: () => undefined }}
      done={{ label: "Add", onPress: () => undefined }}
      doneDisabled
    />
  );
}

function DetailTitle() {
  return (
    <SheetHeader
      title="BTC-USDC"
      titleView={
        <View className="flex-row items-center gap-2">
          <Text className="text-title-lg font-extrabold text-foreground">BTC-USDC</Text>
          <Tag tone="neutral">Perp</Tag>
        </View>
      }
      cancel={{ label: "Close", onPress: () => undefined }}
      rightIcon={{ icon: "star-outline", label: "Add to favorites", onPress: () => undefined }}
    />
  );
}

export const story = defineStory({
  components: ["SheetHeader"],
  summary:
    "sheet 顶栏，全仓唯一形态 = iOS 导航栏：标题居中，左右各一个按钮位。关闭 ✕ 在左；右位只放确认 ✓ / 自定义动作。回上一段占住左位时不再画关闭。iOS 26+ 为系统玻璃圆，其余为实底圆。所有 sheet body 的标题都走它；全屏页头用 Header。",
  cases: [
    { label: "title + close", Demo: TitleOnly },
    { label: "close={false}", Demo: CloseOff },
    { label: "right slot", Demo: WithRight },
    { label: "onBack (多段 sheet)", Demo: WithBack },
    { label: "cancel + done (表单)", Demo: NavBar },
    { label: "doneDisabled (必填未满)", Demo: NavBarDisabled },
    { label: "titleView + rightIcon (详情 sheet)", Demo: DetailTitle },
  ],
});
