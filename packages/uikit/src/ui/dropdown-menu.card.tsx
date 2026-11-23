import { Stage, type ComponentCard } from "../card";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu";

// 舞台常在视口之外：Radix 的碰撞检测以视口为边界，会把内容翻到触发器另一侧或平移，所以关掉
const noFocus = (e: Event) => e.preventDefault();

// 菜单无遮罩，modal={false} 与默认外观无差别，只是免得 body 被锁
export const card: ComponentCard = {
  name: "DropdownMenu",
  group: "Overlays",
  height: 400,
  render: () => (
    <Stage width={900} height={360}>
      <div className="absolute inset-0 flex items-start justify-start p-6">
        <DropdownMenu open modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="outline">Account</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" avoidCollisions={false} onCloseAutoFocus={noFocus}>
            <DropdownMenuLabel>My account</DropdownMenuLabel>
            <DropdownMenuItem>
              Settings
              <DropdownMenuShortcut>⌘,</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuCheckboxItem checked>Show testnet</DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup value="dark">
              <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuSub open>
              <DropdownMenuSubTrigger>Devices</DropdownMenuSubTrigger>
              <DropdownMenuSubContent avoidCollisions={false}>
                <DropdownMenuItem>This device</DropdownMenuItem>
                <DropdownMenuItem>iPhone</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem variant="destructive">Log out</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </Stage>
  ),
};
