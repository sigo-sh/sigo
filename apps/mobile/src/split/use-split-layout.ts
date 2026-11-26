import { useWindowDimensions } from "react-native";

import { splitLayout, type SplitLayout } from "./split-layout.ts";

/** 当前窗口该用双栏还是手机底部标签；窗口缩放、旋转、分屏时随宽度重算。 */
export function useSplitLayout(): SplitLayout {
  return splitLayout(useWindowDimensions().width);
}
