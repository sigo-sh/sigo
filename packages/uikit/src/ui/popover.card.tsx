import { Stage, type ComponentCard } from "../card";
import { Button } from "./button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "./popover";

// 舞台常在视口之外：Radix 的碰撞检测以视口为边界，会把内容翻到触发器另一侧或平移，所以关掉
const noFocus = (e: Event) => e.preventDefault();

export const card: ComponentCard = {
  name: "Popover",
  group: "Overlays",
  height: 280,
  render: () => (
    <Stage width={640} height={240}>
      <div className="absolute inset-0 flex items-start justify-center pt-6">
        <Popover open>
          <PopoverTrigger asChild>
            <Button variant="outline">Open popover</Button>
          </PopoverTrigger>
          <PopoverContent avoidCollisions={false} onOpenAutoFocus={noFocus}>
            <PopoverHeader>
              <PopoverTitle>Leverage</PopoverTitle>
              <PopoverDescription>Applies to new positions on this market.</PopoverDescription>
            </PopoverHeader>
          </PopoverContent>
        </Popover>
      </div>
    </Stage>
  ),
};
