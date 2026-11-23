// `PagerView` 的 reanimated 包装——两种横滑版式（`SwipeTabs` / `SwipePager`）共用这一只。
//
// 单独成模块是为了只调一次 `createAnimatedComponent`：它每调一次造一个新组件类型，两处各造一只
// 等于同一个原生组件在树里有两种身份。
import PagerView from "react-native-pager-view";
import Animated from "react-native-reanimated";

export const AnimatedPagerView = Animated.createAnimatedComponent(PagerView);
