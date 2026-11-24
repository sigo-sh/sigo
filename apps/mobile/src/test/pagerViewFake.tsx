// `react-native-pager-view` 的测试替身：只渲染子节点、透传 props（onPageSelected 等由用例直接调）。
import { createElement, type ReactNode } from "react";

function PagerView({ children, ...props }: { children?: ReactNode }) {
  return createElement("PagerView", props, children);
}

export default PagerView;
