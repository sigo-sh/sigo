import { Stage, type ComponentCard } from "../card";
import { Button } from "./button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./dialog";

// 模态打开态直接摆在 Stage 里（Stage 是 portal 挂载点）；不抢焦点，免得板被滚动
const noFocus = (e: Event) => e.preventDefault();

export const card: ComponentCard = {
  name: "Dialog",
  group: "Overlays",
  height: 360,
  render: () => (
    <div className="flex gap-4">
      <Stage width={640} height={320}>
        <Dialog defaultOpen>
          <DialogContent draggable={false} onOpenAutoFocus={noFocus}>
            <DialogHeader>
              <DialogTitle>Close position</DialogTitle>
              <DialogDescription>
                Market close ETH-PERP at the current mark price.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline">Cancel</Button>
              <Button>Confirm</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Stage>
      <Stage width={640} height={320}>
        <Dialog defaultOpen>
          <DialogContent
            size="sm"
            draggable={false}
            showCloseButton={false}
            onOpenAutoFocus={noFocus}
          >
            <DialogHeader>
              <DialogTitle>Size sm</DialogTitle>
              <DialogDescription>Compact dialog without the close button.</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button>Got it</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </Stage>
    </div>
  ),
};
