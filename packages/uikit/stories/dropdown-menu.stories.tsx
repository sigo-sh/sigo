import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  CheckIcon,
  ChevronDown,
  ChevronRightIcon,
  GripHorizontalIcon,
  LogOutIcon,
  SettingsIcon,
  UserIcon,
} from "lucide-react";

import { Button } from "../src/ui/button";
import { Checkbox } from "../src/ui/checkbox";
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
} from "../src/ui/dropdown-menu";

/**
 * 设计稿间距覆盖（Figma Design System）
 * 基础组件使用 shadcn/ui 官方默认间距，设计稿要求的间距在此通过 data-slot 选择器级联覆盖
 *
 * 对应 token：p-sm=6px, gap-md=8px, px-md=8px, py-sm=6px, p-md=8px
 */
const dsContentSpacing = [
  "p-1.5",
  "[&_[data-slot=dropdown-menu-item]]:gap-2",
  "[&_[data-slot=dropdown-menu-item]]:px-2",
  "[&_[data-slot=dropdown-menu-item]]:py-1.5",
  "[&_[data-slot=dropdown-menu-checkbox-item]]:gap-2",
  "[&_[data-slot=dropdown-menu-checkbox-item]]:py-1.5",
  "[&_[data-slot=dropdown-menu-checkbox-item]]:pr-2",
  "[&_[data-slot=dropdown-menu-radio-item]]:gap-2",
  "[&_[data-slot=dropdown-menu-radio-item]]:py-1.5",
  "[&_[data-slot=dropdown-menu-radio-item]]:pr-2",
  "[&_[data-slot=dropdown-menu-label]]:p-2",
  "[&_[data-slot=dropdown-menu-sub-trigger]]:gap-2",
  "[&_[data-slot=dropdown-menu-sub-trigger]]:px-2",
  "[&_[data-slot=dropdown-menu-sub-trigger]]:py-1.5",
].join(" ");

/** 弹出方向/对齐的通用 argTypes */
const popoverArgTypes = {
  open: {
    control: "boolean",
    description: "是否展开下拉",
  },
  side: {
    control: "select",
    options: ["top", "bottom", "left", "right"],
    description: "下拉弹出方向",
  },
  align: {
    control: "select",
    options: ["start", "center", "end"],
    description: "下拉对齐方式",
  },
} as const;

type PopoverArgs = {
  open?: boolean;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
};

const meta: Meta = {
  title: "BASE COMPONENTS/DropdownMenu",
  component: DropdownMenu,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="flex items-start justify-center p-16">
        <Story />
      </div>
    ),
  ],
};

export default meta;

export const Default: StoryObj<
  PopoverArgs & { disabled?: boolean; showIcons?: boolean; showShortcuts?: boolean }
> = {
  argTypes: {
    disabled: {
      control: "boolean",
      description: "是否禁用菜单项",
    },
    showIcons: {
      control: "boolean",
      description: "是否显示图标",
    },
    showShortcuts: {
      control: "boolean",
      description: "是否显示快捷键",
    },
    ...popoverArgTypes,
  },
  args: {
    open: false,
    side: "bottom",
    align: "start",
    disabled: false,
    showIcons: true,
    showShortcuts: true,
  },
  render: ({
    open,
    side = "bottom",
    align = "start",
    disabled = false,
    showIcons = true,
    showShortcuts = true,
  }) => (
    <DropdownMenu {...(open ? { open: true } : {})}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          菜单 <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className={dsContentSpacing}>
        <DropdownMenuLabel>操作</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={disabled}>
          {showIcons && <UserIcon />}
          个人资料
          {showShortcuts && <DropdownMenuShortcut>⌘P</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled}>
          {showIcons && <SettingsIcon />}
          账户设置
          {showShortcuts && <DropdownMenuShortcut>⌘S</DropdownMenuShortcut>}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={disabled}>
          {showIcons && <LogOutIcon />}
          退出登录
          {showShortcuts && <DropdownMenuShortcut>⌘Q</DropdownMenuShortcut>}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

export const WithCheckbox: StoryObj<PopoverArgs> = {
  argTypes: popoverArgTypes,
  args: {
    open: false,
    side: "bottom",
    align: "start",
  },
  render: ({ open, side = "bottom", align = "start" }) => {
    const [showStatus, setShowStatus] = useState(true);
    const [showActivity, setShowActivity] = useState(false);
    const [showPanel, setShowPanel] = useState(false);

    return (
      <DropdownMenu {...(open ? { open: true } : {})}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            显示设置 <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side={side} align={align} className={dsContentSpacing}>
          <DropdownMenuLabel>面板显示</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem checked={showStatus} onCheckedChange={setShowStatus}>
            状态栏
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={showActivity} onCheckedChange={setShowActivity}>
            活动面板
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={showPanel} onCheckedChange={setShowPanel}>
            侧边栏
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  },
};

export const WithRadio: StoryObj<PopoverArgs> = {
  argTypes: popoverArgTypes,
  args: {
    open: false,
    side: "bottom",
    align: "start",
  },
  render: ({ open, side = "bottom", align = "start" }) => {
    const [position, setPosition] = useState("bottom");

    return (
      <DropdownMenu {...(open ? { open: true } : {})}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            布局位置 <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side={side} align={align} className={dsContentSpacing}>
          <DropdownMenuLabel>面板位置</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={position} onValueChange={setPosition}>
            <DropdownMenuRadioItem value="top">顶部</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="bottom">底部</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="right">右侧</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  },
};

export const WithSubmenu: StoryObj<PopoverArgs> = {
  argTypes: popoverArgTypes,
  args: {
    open: false,
    side: "bottom",
    align: "start",
  },
  render: ({ open, side = "bottom", align = "start" }) => (
    <DropdownMenu {...(open ? { open: true } : {})}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          更多选项 <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className={dsContentSpacing}>
        <DropdownMenuItem>新建窗口</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>邀请用户</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className={dsContentSpacing}>
            <DropdownMenuItem>通过邮件</DropdownMenuItem>
            <DropdownMenuItem>通过链接</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem>批量导入</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem>帮助中心</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

export const Destructive: StoryObj<PopoverArgs> = {
  argTypes: popoverArgTypes,
  args: {
    open: false,
    side: "bottom",
    align: "start",
  },
  render: ({ open, side = "bottom", align = "start" }) => (
    <DropdownMenu {...(open ? { open: true } : {})}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          管理 <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className={dsContentSpacing}>
        <DropdownMenuLabel>账户管理</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem>编辑资料</DropdownMenuItem>
        <DropdownMenuItem>安全设置</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive">删除账户</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

/** Figma: 262-1293 — Equity 两行布局项（标题 + 值 + chevron） */
export const EquityItem: StoryObj<PopoverArgs> = {
  argTypes: popoverArgTypes,
  args: {
    open: false,
    side: "bottom",
    align: "start",
  },
  render: ({ open, side = "bottom", align = "start" }) => (
    <DropdownMenu {...(open ? { open: true } : {})}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost">
          账户 <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side={side} align={align} className={`${dsContentSpacing} w-[216px]`}>
        <DropdownMenuItem className="flex-col items-start gap-0 rounded-lg px-2 py-2">
          <span className="text-muted-foreground text-xs">Equity</span>
          <span className="flex w-full items-center justify-between">
            <span className="text-foreground text-lg font-medium">$35.50</span>
            <ChevronRightIcon className="text-muted-foreground size-5" />
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem className="flex-col items-start gap-0 rounded-lg px-2 py-2">
          <span className="text-muted-foreground text-xs">Available Balance</span>
          <span className="flex w-full items-center justify-between">
            <span className="text-foreground text-lg font-medium">$12.80</span>
            <ChevronRightIcon className="text-muted-foreground size-5" />
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ),
};

/** Figma: 262-2175 — 可选中列表（右侧 CheckIcon 指示选中态） */
export const SelectableList: StoryObj<PopoverArgs> = {
  argTypes: popoverArgTypes,
  args: {
    open: false,
    side: "bottom",
    align: "start",
  },
  render: ({ open, side = "bottom", align = "start" }) => {
    const [selected, setSelected] = useState("cross");

    const items = [
      { value: "cross", label: "Cross" },
      { value: "isolated", label: "Isolated" },
      { value: "portfolio", label: "Portfolio" },
    ];

    return (
      <DropdownMenu {...(open ? { open: true } : {})}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost">
            保证金模式 <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={side}
          align={align}
          className={`${dsContentSpacing} w-[216px] space-y-px`}
        >
          {items.map((item) => (
            <DropdownMenuItem
              key={item.value}
              className="justify-between"
              selected={selected === item.value}
              onSelect={() => setSelected(item.value)}
            >
              {item.label}
              {selected === item.value && <CheckIcon className="text-foreground size-5" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  },
};

/** Figma: 1525-12082 + 285-1454 — 嵌入 Checkbox 的列表（带 Label 标题和拖拽手柄） */
export const CheckboxList: StoryObj<PopoverArgs> = {
  argTypes: popoverArgTypes,
  args: {
    open: false,
    side: "bottom",
    align: "start",
  },
  render: ({ open, side = "bottom", align = "start" }) => {
    const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({
      price: true,
      amount: true,
      total: false,
      time: false,
    });

    const toggleItem = (key: string) => {
      setCheckedItems((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const items = [
      { key: "price", label: "Price" },
      { key: "amount", label: "Amount" },
      { key: "total", label: "Total" },
      { key: "time", label: "Time" },
    ];

    return (
      <DropdownMenu {...(open ? { open: true } : {})}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost">
            列设置 <ChevronDown />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side={side} align={align} className={`${dsContentSpacing} w-[240px]`}>
          <DropdownMenuLabel>显示列</DropdownMenuLabel>
          {items.map((item) => (
            <DropdownMenuItem
              key={item.key}
              className="justify-between"
              onSelect={(e) => {
                e.preventDefault();
                toggleItem(item.key);
              }}
            >
              <span className="flex items-center gap-2">
                <Checkbox
                  size="md"
                  checked={checkedItems[item.key] ?? false}
                  onCheckedChange={() => toggleItem(item.key)}
                />
                <span className="text-foreground text-sm">{item.label}</span>
              </span>
              <GripHorizontalIcon className="text-muted-foreground size-5" />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  },
};
