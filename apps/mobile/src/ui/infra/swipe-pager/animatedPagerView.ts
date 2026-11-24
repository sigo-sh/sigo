// `PagerView` 的 reanimated 包装；只调一次 `createAnimatedComponent`。
import PagerView from "react-native-pager-view";
import Animated from "react-native-reanimated";

export const AnimatedPagerView = Animated.createAnimatedComponent(PagerView);
