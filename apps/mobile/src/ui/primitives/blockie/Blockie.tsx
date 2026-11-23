// 自建原语 · 钱包头像 identicon（mobile-portfolio-account-shell issue 02）—— 地址 → 确定性圆形头像。
// 视觉对照设计稿 mockup `Blockie`：镜像 5×5 格子。RN 无 CSS grid → react-native-svg 画格子，
// 外层圆角 View 裁切成圆 + 暗底。纯算法在 blockieMath.ts，组件只渲染。
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { BLOCKIE_GRID, computeBlockie } from "./blockieMath";

interface BlockieProps {
  address: string;
  /** 圆直径（px），默认 40，对齐 Header chip。 */
  size?: number;
}

/** 前景格 → 单条 path（每格一个 1×1 闭合方块，viewBox 单位）。 */
function blockiePath(cells: readonly boolean[], n: number): string {
  return cells.map((on, i) => (on ? `M${i % n} ${Math.floor(i / n)}h1v1h-1z` : "")).join("");
}

export function Blockie({ address, size = 40 }: BlockieProps) {
  const { cells, bg, fg } = computeBlockie(address);
  const n = BLOCKIE_GRID;

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        backgroundColor: bg,
      }}
    >
      {/* 前景格并成一条 Path 一次填充：逐格 Rect 时 size/n 非整数（36/5=7.2），相邻格各自抗锯齿会在行间留浅色细缝；
          react-native-svg 不支持 shape-rendering=crispEdges，单路径填充是等效解 */}
      <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
        <Path d={blockiePath(cells, n)} fill={fg} />
      </Svg>
    </View>
  );
}
