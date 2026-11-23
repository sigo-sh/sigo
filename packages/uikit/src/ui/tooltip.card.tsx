import { Stage, type ComponentCard } from "../card";
import { Button } from "./button";
import { Tooltip, TooltipProvider } from "./tooltip";

// 舞台常在视口之外：Radix 的碰撞检测以视口为边界，会把内容翻到触发器另一侧或平移，所以关掉
const sides = ["top", "right", "bottom", "left"] as const;

export const card: ComponentCard = {
  name: "Tooltip",
  group: "Overlays",
  height: 220,
  render: () => (
    <Stage width={900} height={180}>
      <TooltipProvider>
        <div className="absolute inset-0 flex items-center justify-around">
          {sides.map((side) => (
            <Tooltip
              key={side}
              open
              side={side}
              content={`Tooltip ${side}`}
              contentProps={{ avoidCollisions: false }}
            >
              <Button variant="outline">{side}</Button>
            </Tooltip>
          ))}
        </div>
      </TooltipProvider>
    </Stage>
  ),
};
