import { Stage, type ComponentCard } from "../card";
import { Button } from "./button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "./drawer";

const noFocus = (e: Event) => e.preventDefault();

export const card: ComponentCard = {
  name: "Drawer",
  group: "Overlays",
  height: 400,
  render: () => (
    <div className="flex gap-4">
      {(["bottom", "right"] as const).map((direction) => (
        <Stage key={direction} width={640} height={360}>
          <Drawer defaultOpen direction={direction} dismissible={false}>
            <DrawerContent onOpenAutoFocus={noFocus}>
              <DrawerHeader>
                <DrawerTitle>Drawer: {direction}</DrawerTitle>
                <DrawerDescription>Modal drawer (vaul) with overlay.</DrawerDescription>
              </DrawerHeader>
              <DrawerFooter>
                <Button>Confirm</Button>
                <Button variant="outline">Cancel</Button>
              </DrawerFooter>
            </DrawerContent>
          </Drawer>
        </Stage>
      ))}
    </div>
  ),
};
