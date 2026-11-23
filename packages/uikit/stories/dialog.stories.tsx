import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { Button } from "../src/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../src/ui/dialog";
import { ScrollArea, ScrollBar } from "../src/ui/scroll-area";

const meta: Meta<typeof Dialog> = {
  title: "BASE COMPONENTS/Dialog",
  component: Dialog,
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj<typeof Dialog>;

export const Default: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Open Dialog (Most Common)</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Dialog Title</DialogTitle>
        </DialogHeader>
        <div className=""> dialog content 1 (gap 12px between contents)</div>
        <div className=""> dialog content 2</div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button variant="secondary">Confirm</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
};

export const WithoutCloseButton: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">
          No Close Button, Single footer button, With description,Custom content width
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="sm:max-w-120">
        <DialogHeader>
          <DialogTitle>No Close Button</DialogTitle>
          <DialogDescription>
            This dialog does not have a close button in the top-right corner.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Confirm</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
};

export const Draggable: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Draggable Dialog</Button>
      </DialogTrigger>
      <DialogContent draggable>
        <DialogHeader>
          <DialogTitle>Drag me by the title</DialogTitle>
        </DialogHeader>
        <div>Try dragging this dialog by its title bar.</div>
        <div>The dialog is constrained within the viewport.</div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button variant="secondary">Confirm</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
};

export const WithScrollableContent: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">With Scrollable Content</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Scrollable Content</DialogTitle>
        </DialogHeader>
        <ScrollArea className="max-h-[calc(100vh-240px)]">
          <div className="h-500"> 2000px height content</div>
          <ScrollBar orientation="vertical" />
        </ScrollArea>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Confirm</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
};

/** 多层弹窗叠加：Modal Stack 自动管理 z-index，只有最顶层显示遮罩 */
export const StackedDialogs: Story = {
  render: () => <StackedDialogsDemo />,
};

function StackedDialogsDemo() {
  const [open2, setOpen2] = useState(false);

  return (
    <>
      <Dialog>
        <DialogTrigger asChild>
          <Button variant="outline">Open Stacked Dialogs</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>First Dialog (z-index: 50)</DialogTitle>
            <DialogDescription>Open a second dialog on top of this one.</DialogDescription>
          </DialogHeader>
          <div>First dialog content</div>
          <DialogFooter>
            <Button onClick={() => setOpen2(true)}>Open Second Dialog</Button>
            <DialogClose asChild>
              <Button variant="secondary">Close</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open2} onOpenChange={setOpen2}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Second Dialog (z-index: 60)</DialogTitle>
            <DialogDescription>
              This dialog is on top. The stack only shows the overlay for the topmost dialog.
            </DialogDescription>
          </DialogHeader>
          <div>Second dialog content</div>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary">Close</Button>
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 无遮罩弹窗：overlay={false} */
export const NoOverlay: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Dialog Without Overlay</Button>
      </DialogTrigger>
      <DialogContent overlay={false}>
        <DialogHeader>
          <DialogTitle>No Overlay</DialogTitle>
          <DialogDescription>
            This dialog has no background overlay. Content behind remains visible while the dialog
            keeps modal focus behavior.
          </DialogDescription>
        </DialogHeader>
        <div>Dialog content without overlay</div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
};

/** 路由变化自动关闭：默认 closeOnRouteChange=true */
export const CloseOnRouteChange: Story = {
  render: () => (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Open (auto-close on route change)</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Auto Close on Route Change</DialogTitle>
          <DialogDescription>
            This dialog will automatically close when the URL changes (popstate, pushState,
            replaceState, or hashchange).
          </DialogDescription>
        </DialogHeader>
        <div>Try navigating. The dialog will close automatically.</div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Close Manually</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ),
};
