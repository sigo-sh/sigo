// 地址头像 identicon：地址 → 确定性圆形头像。镜像 5×5 格子，react-native-svg 画格子。
// 纯算法在 blockieMath.ts，组件只渲染。
import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { BLOCKIE_GRID, computeBlockie } from "./blockieMath.ts";

interface BlockieProps {
  readonly address: string;
  /** 圆直径（px），默认 40。 */
  readonly size?: number;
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
      <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
        <Path d={blockiePath(cells, n)} fill={fg} />
      </Svg>
    </View>
  );
}
