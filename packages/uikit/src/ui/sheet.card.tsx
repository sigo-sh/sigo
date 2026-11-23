import { Stage, type ComponentCard } from "../card";
import { Button } from "./button";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "./sheet";

const noFocus = (e: Event) => e.preventDefault();
const sides = ["right", "left", "bottom", "top"] as const;

// 四个方向的模态 Sheet（默认 modal），各占一个舞台（左右侧 Sheet 定宽 w-96，舞台须 > 384）
export const card: ComponentCard = {
  name: "Sheet",
  group: "Overlays",
  height: 700,
  render: () => (
    <div className="flex flex-wrap gap-4">
      {sides.map((side) => (
        <Stage key={side} width={640} height={320}>
          <Sheet defaultOpen>
            <SheetContent side={side} onOpenAutoFocus={noFocus}>
              <SheetHeader>
                <SheetTitle>Side: {side}</SheetTitle>
                <SheetDescription>Modal sheet with overlay.</SheetDescription>
              </SheetHeader>
              <SheetBody>
                <p className="type-body text-muted-foreground">Sheet body content.</p>
              </SheetBody>
              <SheetFooter>
                <Button>Save</Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </Stage>
      ))}
    </div>
  ),
};
