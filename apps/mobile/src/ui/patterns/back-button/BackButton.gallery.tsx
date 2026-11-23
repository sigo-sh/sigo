import { defineStory } from "../../gallery-kit/story";
import { BackButton } from "./BackButton";

function Default() {
  return <BackButton onPress={() => undefined} />;
}

export const story = defineStory({
  components: ["BackButton"],
  summary:
    "页头之外的统一返回键：iOS 26+ 为系统字形玻璃圆（chevron.backward），旧系统 / Android 为 36×36 满对比直箭头。页头返回归原生导航栏（Header），多段 sheet 用 SheetHeader 的 onBack，别再各自拼 IconButton。",
  cases: [{ label: "default", Demo: Default }],
});
