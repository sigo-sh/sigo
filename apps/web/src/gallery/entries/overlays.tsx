import { TrashIcon } from "lucide-react";
import { useEffect, useState } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuPortal,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerOverlay,
  DrawerPortal,
  DrawerTitle,
  DrawerTrigger,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  FlatAlertDialogContent,
  FlatDialogContent,
  FlatDropdownMenuContent,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  Menubar,
  MenubarCheckboxItem,
  MenubarContent,
  MenubarGroup,
  MenubarItem,
  MenubarLabel,
  MenubarMenu,
  MenubarPortal,
  MenubarRadioGroup,
  MenubarRadioItem,
  MenubarSeparator,
  MenubarShortcut,
  MenubarSub,
  MenubarSubContent,
  MenubarSubTrigger,
  MenubarTrigger,
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuIndicator,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
  NavigationMenuViewport,
  navigationMenuTriggerStyle,
  Popover,
  PopoverAnchor,
  PopoverArrow,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  PortalContainerProvider,
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  toast,
  Toaster,
  Tooltip,
  TooltipContent,
  TooltipDescription,
  TooltipProvider,
  TooltipTitle,
  TooltipTrigger,
} from "../../ui/index.ts";
import type { GalleryGroup } from "../entry.ts";
import { GalleryState } from "../gallery-frame.tsx";

function AlertDialogGallery() {
  return (
    <GalleryState title="展开：带图标">
      <AlertDialog open>
        <AlertDialogTrigger asChild>
          <Button variant="destructive">删除终端</Button>
        </AlertDialogTrigger>
        <AlertDialogPortal>
          <AlertDialogOverlay />
        </AlertDialogPortal>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogMedia>
              <TrashIcon aria-hidden="true" />
            </AlertDialogMedia>
            <AlertDialogTitle>关闭这个终端？</AlertDialogTitle>
            <AlertDialogDescription>终端里正在运行的程序会被结束。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive">关闭</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </GalleryState>
  );
}

function FlatAlertDialogGallery() {
  return (
    <GalleryState title="展开：小号">
      <AlertDialog open>
        <FlatAlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>退出这台电脑？</AlertDialogTitle>
            <AlertDialogDescription>再次连接需要重新确认设备。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction>退出</AlertDialogAction>
          </AlertDialogFooter>
        </FlatAlertDialogContent>
      </AlertDialog>
    </GalleryState>
  );
}

function DialogGallery() {
  return (
    <GalleryState title="展开：标题、正文、底栏">
      <Dialog open>
        <DialogTrigger asChild>
          <Button>重命名</Button>
        </DialogTrigger>
        <DialogPortal>
          <DialogOverlay />
        </DialogPortal>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>重命名终端</DialogTitle>
            <DialogDescription>新名字会同步到所有设备。</DialogDescription>
          </DialogHeader>
          <p>当前名称：claude · sigo</p>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">取消</Button>
            </DialogClose>
            <Button variant="accent">保存</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </GalleryState>
  );
}

function FlatDialogGallery() {
  return (
    <GalleryState title="展开：小号">
      <Dialog open>
        <FlatDialogContent size="sm">
          <DialogHeader>
            <DialogTitle>添加手机</DialogTitle>
            <DialogDescription>用手机扫码登录同一个账号。</DialogDescription>
          </DialogHeader>
          <DialogFooter showCloseButton />
        </FlatDialogContent>
      </Dialog>
    </GalleryState>
  );
}

function CommandDialogGallery() {
  return (
    <GalleryState title="展开">
      <CommandDialog open title="命令面板" description="搜索命令">
        <CommandInput placeholder="输入命令" />
        <CommandList>
          <CommandEmpty>没有匹配的命令</CommandEmpty>
          <CommandGroup heading="终端">
            <CommandItem>
              新建终端
              <CommandShortcut>⌘T</CommandShortcut>
            </CommandItem>
            <CommandItem>关闭终端</CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </GalleryState>
  );
}

function DrawerGallery() {
  return (
    <GalleryState title="展开">
      <Drawer open>
        <DrawerTrigger asChild>
          <Button>打开抽屉</Button>
        </DrawerTrigger>
        <DrawerPortal>
          <DrawerOverlay />
        </DrawerPortal>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>快速回复</DrawerTitle>
            <DrawerDescription>选一条回复发给 agent。</DrawerDescription>
          </DrawerHeader>
          <DrawerFooter>
            <Button variant="accent">发送</Button>
            <DrawerClose asChild>
              <Button variant="outline">取消</Button>
            </DrawerClose>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    </GalleryState>
  );
}

function SheetGallery() {
  return (
    <GalleryState title="展开：右侧">
      <Sheet open>
        <SheetTrigger asChild>
          <Button>打开面板</Button>
        </SheetTrigger>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>终端详情</SheetTitle>
            <SheetDescription>claude · sigo</SheetDescription>
          </SheetHeader>
          <SheetBody>
            <p>运行于 MacBook Pro，等你处理。</p>
          </SheetBody>
          <SheetFooter>
            <SheetClose asChild>
              <Button variant="outline">关闭</Button>
            </SheetClose>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </GalleryState>
  );
}

function DropdownMenuGallery() {
  return (
    <GalleryState title="展开：分组、勾选、单选、子菜单">
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">窗格菜单</Button>
        </DropdownMenuTrigger>
        <DropdownMenuPortal>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>窗格</DropdownMenuLabel>
            <DropdownMenuGroup>
              <DropdownMenuItem>
                向右拆分
                <DropdownMenuShortcut>⌘D</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem disabled>向下拆分</DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked>显示标题栏</DropdownMenuCheckboxItem>
            <DropdownMenuRadioGroup value="13">
              <DropdownMenuRadioItem value="13">字号 13</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="15">字号 15</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuSub open>
              <DropdownMenuSubTrigger>移到 Space</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuItem>Sigo</DropdownMenuItem>
                <DropdownMenuItem>中继</DropdownMenuItem>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuItem variant="destructive">关闭终端</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenuPortal>
      </DropdownMenu>
    </GalleryState>
  );
}

function FlatDropdownMenuGallery() {
  return (
    <GalleryState title="展开">
      <DropdownMenu open modal={false}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">扁平菜单</Button>
        </DropdownMenuTrigger>
        <FlatDropdownMenuContent align="start">
          <DropdownMenuLabel>排序</DropdownMenuLabel>
          <DropdownMenuItem>按名称</DropdownMenuItem>
          <DropdownMenuItem>按时间</DropdownMenuItem>
        </FlatDropdownMenuContent>
      </DropdownMenu>
    </GalleryState>
  );
}

function ContextMenuGallery() {
  return (
    <GalleryState title="右键展开">
      <ContextMenu modal={false}>
        <ContextMenuTrigger asChild>
          <div
            data-gallery-trigger
            className="grid h-24 w-60 place-items-center rounded-container border border-dashed border-line text-fg-muted"
          >
            在这里右键
          </div>
        </ContextMenuTrigger>
        <ContextMenuPortal>
          <ContextMenuContent>
            <ContextMenuLabel>终端</ContextMenuLabel>
            <ContextMenuGroup>
              <ContextMenuItem>
                复制
                <ContextMenuShortcut>⌘C</ContextMenuShortcut>
              </ContextMenuItem>
              <ContextMenuItem disabled>粘贴</ContextMenuItem>
            </ContextMenuGroup>
            <ContextMenuSeparator />
            <ContextMenuCheckboxItem checked>跟随输出</ContextMenuCheckboxItem>
            <ContextMenuRadioGroup value="theme">
              <ContextMenuRadioItem value="theme">配色跟随主题</ContextMenuRadioItem>
              <ContextMenuRadioItem value="dark">始终深色</ContextMenuRadioItem>
            </ContextMenuRadioGroup>
            <ContextMenuSeparator />
            <ContextMenuSub>
              <ContextMenuSubTrigger>更多</ContextMenuSubTrigger>
              <ContextMenuSubContent>
                <ContextMenuItem>清屏</ContextMenuItem>
              </ContextMenuSubContent>
            </ContextMenuSub>
          </ContextMenuContent>
        </ContextMenuPortal>
      </ContextMenu>
    </GalleryState>
  );
}

function PopoverGallery() {
  return (
    <GalleryState title="展开：标题、说明、箭头">
      <Popover open>
        <PopoverAnchor asChild>
          <span className="inline-block">
            <PopoverTrigger asChild>
              <Button variant="outline">筛选</Button>
            </PopoverTrigger>
          </span>
        </PopoverAnchor>
        <PopoverContent align="start">
          <PopoverHeader>
            <PopoverTitle>筛选电脑</PopoverTitle>
            <PopoverDescription>只显示在线的电脑。</PopoverDescription>
          </PopoverHeader>
          <PopoverArrow />
        </PopoverContent>
      </Popover>
    </GalleryState>
  );
}

function PortalContainerGallery() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return (
    <GalleryState title="浮层挂到指定容器">
      <div
        ref={setContainer}
        className="relative h-48 w-96 rounded-container border border-line p-3"
      >
        <PortalContainerProvider container={container}>
          {container && (
            <Popover open>
              <PopoverTrigger asChild>
                <Button variant="outline">容器内的浮层</Button>
              </PopoverTrigger>
              <PopoverContent align="start">挂在虚线框里</PopoverContent>
            </Popover>
          )}
        </PortalContainerProvider>
      </div>
    </GalleryState>
  );
}

function HoverCardGallery() {
  return (
    <GalleryState title="展开">
      <HoverCard open>
        <HoverCardTrigger asChild>
          <Button variant="link">MacBook Pro</Button>
        </HoverCardTrigger>
        <HoverCardContent align="start">
          <p className="m-0">在线 · 4 个终端，其中 1 个等你处理。</p>
        </HoverCardContent>
      </HoverCard>
    </GalleryState>
  );
}

function TooltipGallery() {
  return (
    <TooltipProvider>
      <GalleryState title="默认配色">
        <Tooltip open>
          <TooltipTrigger asChild>
            <Button variant="outline">新建终端</Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <TooltipTitle>新建终端</TooltipTitle>
            <TooltipDescription>在当前 Space 打开</TooltipDescription>
          </TooltipContent>
        </Tooltip>
      </GalleryState>
      <div className="h-16" />
      <GalleryState title="反色">
        <Tooltip open>
          <TooltipTrigger asChild>
            <Button variant="outline">拆分</Button>
          </TooltipTrigger>
          <TooltipContent side="right" color="inverted">
            ⌘D
          </TooltipContent>
        </Tooltip>
      </GalleryState>
    </TooltipProvider>
  );
}

function ToasterGallery() {
  useEffect(() => {
    toast.success("已保存外观设置", { id: "success" });
    toast.error("连接中继失败", { id: "error", description: "检查网络后重试。" });
    toast.warning("电脑离线", { id: "warning" });
    toast("新设备已连接", {
      id: "action",
      action: { label: "查看", onClick: () => undefined },
      cancel: { label: "忽略", onClick: () => undefined },
    });
  }, []);
  return (
    <GalleryState title="success / error / warning / 带按钮">
      <Toaster duration={Number.POSITIVE_INFINITY} visibleToasts={4} />
    </GalleryState>
  );
}

function MenubarGallery() {
  return (
    <GalleryState title="展开：文件菜单">
      <Menubar defaultValue="file">
        <MenubarMenu value="file">
          <MenubarTrigger>文件</MenubarTrigger>
          <MenubarPortal>
            <MenubarContent>
              <MenubarLabel>终端</MenubarLabel>
              <MenubarGroup>
                <MenubarItem>
                  新建
                  <MenubarShortcut>⌘T</MenubarShortcut>
                </MenubarItem>
                <MenubarItem disabled>另存</MenubarItem>
              </MenubarGroup>
              <MenubarSeparator />
              <MenubarCheckboxItem checked>自动保存</MenubarCheckboxItem>
              <MenubarRadioGroup value="a">
                <MenubarRadioItem value="a">舒适</MenubarRadioItem>
                <MenubarRadioItem value="b">紧凑</MenubarRadioItem>
              </MenubarRadioGroup>
              <MenubarSeparator />
              <MenubarSub>
                <MenubarSubTrigger>最近打开</MenubarSubTrigger>
                <MenubarSubContent>
                  <MenubarItem>claude · sigo</MenubarItem>
                </MenubarSubContent>
              </MenubarSub>
            </MenubarContent>
          </MenubarPortal>
        </MenubarMenu>
        <MenubarMenu value="view">
          <MenubarTrigger>视图</MenubarTrigger>
          <MenubarContent>
            <MenubarItem>放大</MenubarItem>
          </MenubarContent>
        </MenubarMenu>
      </Menubar>
    </GalleryState>
  );
}

function NavigationMenuGallery() {
  return (
    <GalleryState title="展开：产品">
      <NavigationMenu defaultValue="product">
        <NavigationMenuList>
          <NavigationMenuItem value="product">
            <NavigationMenuTrigger>产品</NavigationMenuTrigger>
            <NavigationMenuContent>
              <ul className="m-0 grid w-60 list-none gap-1 p-0">
                <li>
                  <NavigationMenuLink href="#desktop">桌面工作台</NavigationMenuLink>
                </li>
                <li>
                  <NavigationMenuLink href="#mobile">手机</NavigationMenuLink>
                </li>
              </ul>
            </NavigationMenuContent>
          </NavigationMenuItem>
          <NavigationMenuItem value="docs">
            <NavigationMenuLink href="#docs" className={navigationMenuTriggerStyle()}>
              文档
            </NavigationMenuLink>
          </NavigationMenuItem>
          <NavigationMenuIndicator />
        </NavigationMenuList>
      </NavigationMenu>
    </GalleryState>
  );
}

export const overlayEntries = {
  "alert-dialog": {
    covers: [
      AlertDialog,
      AlertDialogAction,
      AlertDialogCancel,
      AlertDialogContent,
      AlertDialogDescription,
      AlertDialogFooter,
      AlertDialogHeader,
      AlertDialogMedia,
      AlertDialogOverlay,
      AlertDialogPortal,
      AlertDialogTitle,
      AlertDialogTrigger,
    ],
    render: AlertDialogGallery,
  },
  "command-dialog": {
    covers: [
      CommandDialog,
      CommandEmpty,
      CommandGroup,
      CommandInput,
      CommandItem,
      CommandList,
      CommandShortcut,
    ],
    render: CommandDialogGallery,
  },
  "context-menu": {
    covers: [
      ContextMenu,
      ContextMenuCheckboxItem,
      ContextMenuContent,
      ContextMenuGroup,
      ContextMenuItem,
      ContextMenuLabel,
      ContextMenuPortal,
      ContextMenuRadioGroup,
      ContextMenuRadioItem,
      ContextMenuSeparator,
      ContextMenuShortcut,
      ContextMenuSub,
      ContextMenuSubContent,
      ContextMenuSubTrigger,
      ContextMenuTrigger,
    ],
    render: ContextMenuGallery,
  },
  dialog: {
    covers: [
      Dialog,
      DialogClose,
      DialogContent,
      DialogDescription,
      DialogFooter,
      DialogHeader,
      DialogOverlay,
      DialogPortal,
      DialogTitle,
      DialogTrigger,
    ],
    render: DialogGallery,
  },
  drawer: {
    covers: [
      Drawer,
      DrawerClose,
      DrawerContent,
      DrawerDescription,
      DrawerFooter,
      DrawerHeader,
      DrawerOverlay,
      DrawerPortal,
      DrawerTitle,
      DrawerTrigger,
    ],
    render: DrawerGallery,
  },
  "dropdown-menu": {
    covers: [
      DropdownMenu,
      DropdownMenuCheckboxItem,
      DropdownMenuContent,
      DropdownMenuGroup,
      DropdownMenuItem,
      DropdownMenuLabel,
      DropdownMenuPortal,
      DropdownMenuRadioGroup,
      DropdownMenuRadioItem,
      DropdownMenuSeparator,
      DropdownMenuShortcut,
      DropdownMenuSub,
      DropdownMenuSubContent,
      DropdownMenuSubTrigger,
      DropdownMenuTrigger,
    ],
    render: DropdownMenuGallery,
  },
  "flat-alert-dialog": { covers: [FlatAlertDialogContent], render: FlatAlertDialogGallery },
  "flat-dialog": { covers: [FlatDialogContent], render: FlatDialogGallery },
  "flat-dropdown-menu": { covers: [FlatDropdownMenuContent], render: FlatDropdownMenuGallery },
  "hover-card": {
    covers: [HoverCard, HoverCardContent, HoverCardTrigger],
    render: HoverCardGallery,
  },
  menubar: {
    covers: [
      Menubar,
      MenubarCheckboxItem,
      MenubarContent,
      MenubarGroup,
      MenubarItem,
      MenubarLabel,
      MenubarMenu,
      MenubarPortal,
      MenubarRadioGroup,
      MenubarRadioItem,
      MenubarSeparator,
      MenubarShortcut,
      MenubarSub,
      MenubarSubContent,
      MenubarSubTrigger,
      MenubarTrigger,
    ],
    render: MenubarGallery,
  },
  "navigation-menu": {
    covers: [
      NavigationMenu,
      NavigationMenuContent,
      NavigationMenuIndicator,
      NavigationMenuItem,
      NavigationMenuLink,
      NavigationMenuList,
      NavigationMenuTrigger,
      NavigationMenuViewport,
    ],
    render: NavigationMenuGallery,
  },
  popover: {
    covers: [
      Popover,
      PopoverAnchor,
      PopoverArrow,
      PopoverContent,
      PopoverDescription,
      PopoverHeader,
      PopoverTitle,
      PopoverTrigger,
    ],
    render: PopoverGallery,
  },
  "portal-container": { covers: [PortalContainerProvider], render: PortalContainerGallery },
  sheet: {
    covers: [
      Sheet,
      SheetBody,
      SheetClose,
      SheetContent,
      SheetDescription,
      SheetFooter,
      SheetHeader,
      SheetTitle,
      SheetTrigger,
    ],
    render: SheetGallery,
  },
  toaster: { covers: [Toaster], render: ToasterGallery },
  tooltip: {
    covers: [
      Tooltip,
      TooltipContent,
      TooltipDescription,
      TooltipProvider,
      TooltipTitle,
      TooltipTrigger,
    ],
    render: TooltipGallery,
  },
} satisfies GalleryGroup;
