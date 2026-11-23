// 虚拟化列表单门（ADR-0124 决策 5）—— `apps/mobile` 唯一的列表原语出口。
//
// NativeWind v4 的 `react-native-css-interop@0.2.6` 只给核心 RN 组件 + SafeAreaView 预注册
// className→style 映射（`dist/runtime/components.js`），FlashList 不在其中，故在此补注册一次。
// 注册与出口绑在同一个模块，是为了让「拿到组件」必然先跑过注册，不留「忘了引那句副作用」的缝。
//
// 🔴 **本仓实测修正 ADR-0124 决策 5 的射程**（SIGLA-663，iPhone 17 simulator）：
//   - 该 ADR 称不注册则 `contentContainerClassName` 被 `...rest` 透传后忽略、底部留白静默消失。
//     实测**不成立**——撤掉本注册、冷启 JS VM，`pb-6` 的留白照样在。原因是
//     `components.js` 已给 `ScrollView` 预注册了 `contentContainerClassName → contentContainerStyle`，
//     而 flash-list 正是把未识别 props 经 `...rest` 交给内层 scroller ⇒ 这一个 prop 自己就能落地。
//   - 类响应确已量到：`pb-6` → `pb-40` 时最后一行上移 **119pt** = (10 − 1.5) × 14（NativeWind 在 RN 下
//     rem = 14）⇒ `pb-6` 恰为 **21pt**，与 SIGLA-661 的 141 = 120 + 21 逐字吻合。
//   - ⇒ 真正只能靠本注册落地的是 `className` 落到**外层** FlashList（而非内层 scroller）与两个
//     `List*ComponentClassName`（本仓当前零使用）。注册保留：零边际成本，且消掉「哪个 prop 走哪条路」
//     这个没人该去记的区分。
//
// ⚠️ 这里导出的是**原组件**而不是 `remapProps` 的返回值，两条理由：
//   1. 运行时等价——`remapProps` 把 wrapper 写进 `interopComponents` 全局表，NativeWind 的 jsx
//      runtime 在建元素时做 `interopComponents.get(type) ?? type`，用原组件写 JSX 同样被换壳。
//   2. 类型不等价——返回值签名是 `ComponentType<ComponentProps<C> & …>`，会把 flash-list 的
//      `<T>(props: RecyclerViewProps<T>) => JSX.Element` 擦成 `T = unknown`，`data` / `renderItem`
//      的行类型全丢。导出原组件才留得住泛型。
import { FlashList as BareFlashList } from "@shopify/flash-list";
import { remapProps } from "nativewind";

remapProps(BareFlashList, {
  className: "style",
  contentContainerClassName: "contentContainerStyle",
  ListHeaderComponentClassName: "ListHeaderComponentStyle",
  ListFooterComponentClassName: "ListFooterComponentStyle",
});

export const FlashList = BareFlashList;
export type { FlashListProps, FlashListRef, ListRenderItemInfo } from "@shopify/flash-list";
