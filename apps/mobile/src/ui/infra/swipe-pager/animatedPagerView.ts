// `PagerView` 的 reanimated 包装：横滑版式共用同一只，避免同一原生组件在树里有两种身份。
import PagerView from "react-native-pager-view";
import Animated from "react-native-reanimated";

export const AnimatedPagerView = Animated.createAnimatedComponent(PagerView);
