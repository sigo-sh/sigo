import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "../src/ui/drawer";
import { card } from "../src/ui/drawer.card";

const meta: Meta<typeof Drawer> = {
  title: "BASE COMPONENTS/Drawer",
  component: Drawer,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Drawer>;

export const Interactive: Story = {
  render: () => (
    <Drawer>
      <DrawerTrigger asChild>
        <Button variant="secondary">Open Drawer</Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Close Position</DrawerTitle>
          <DrawerDescription>Review the order before you confirm.</DrawerDescription>
        </DrawerHeader>
        <DrawerFooter>
          <Button>Confirm</Button>
          <DrawerClose asChild>
            <Button variant="outline">Cancel</Button>
          </DrawerClose>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  ),
};

// 打开态矩阵复用组件卡（ADR-0228 决策 2）。
// 不进 docs 页：modal 打开态会给 body 加 pointer-events: none，同页其他 story 就点不动了。
export const Variants: Story = {
  tags: ["!autodocs"],
  render: () => <>{card.render()}</>,
};
