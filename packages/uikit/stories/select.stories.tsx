import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChevronDownIcon } from "lucide-react";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../src/ui/select";

const COIN_ICON_URL = (symbol: string) => `https://app.hyperliquid.xyz/coins/${symbol}.svg`;

function CoinIcon({ symbol }: { symbol: string }) {
  return <img src={COIN_ICON_URL(symbol)} alt={symbol} className="size-5 shrink-0 rounded-full" />;
}

const COINS = [
  { value: "btc", label: "BTC" },
  { value: "eth", label: "ETH" },
  { value: "sol", label: "SOL" },
  { value: "doge", label: "DOGE" },
  { value: "avax", label: "AVAX" },
  { value: "arb", label: "ARB" },
] as const;

type CoinValue = (typeof COINS)[number]["value"];

const COIN_MAP = new Map(COINS.map((c) => [c.value, c]));

type StoryArgs = {
  size?: "sm" | "default";
  disabled?: boolean;
  open?: boolean;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
};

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
  disabled: {
    control: "boolean",
    description: "是否禁用",
  },
} as const;

/**
 * 设计稿间距覆盖（Figma Design System）
 * 基础组件使用 shadcn/ui 官方默认间距，设计稿要求的间距在此通过 data-slot 选择器级联覆盖
 *
 * 对应 token：p-sm=6px, gap-md=8px, py-sm=6px, pl-md=8px, pr-md=8px
 */
const dsContentSpacing = [
  "[&_[data-position]]:p-1.5",
  "[&_[data-slot=select-item]]:gap-2",
  "[&_[data-slot=select-item]]:py-1.5",
  "[&_[data-slot=select-item]]:pl-2",
  "[&_[data-slot=select-item]]:pr-2",
].join(" ");

const sizeArgType = {
  size: {
    control: "select",
    options: ["sm", "default"],
    description: "触发器尺寸",
  },
} as const;

const selectArgTypes = {
  ...sizeArgType,
  ...popoverArgTypes,
};

const meta: Meta = {
  title: "BASE COMPONENTS/Select",
  component: Select,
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

export const Default: StoryObj<StoryArgs> = {
  argTypes: selectArgTypes,
  args: {
    size: "default",
    disabled: false,
    open: false,
    side: "bottom",
    align: "center",
  },
  render: ({ size = "default", disabled = false, open, side = "bottom", align = "center" }) => (
    <Select disabled={disabled} {...(open ? { open: true } : {})}>
      <SelectTrigger size={size}>
        <SelectValue placeholder="选择交易对" />
      </SelectTrigger>
      <SelectContent
        side={side}
        align={align}
        className={`${dsContentSpacing} [&_[data-slot=select-item]+[data-slot=select-item]]:mt-px`}
      >
        <SelectItem value="btc-usdt">BTC-USDT</SelectItem>
        <SelectItem value="eth-usdt">ETH-USDT</SelectItem>
        <SelectItem value="sol-usdt">SOL-USDT</SelectItem>
      </SelectContent>
    </Select>
  ),
};

export const WithGroups: StoryObj<StoryArgs> = {
  argTypes: selectArgTypes,
  args: {
    size: "default",
    disabled: false,
    open: false,
    side: "bottom",
    align: "center",
  },
  render: ({ size = "default", disabled = false, open, side = "bottom", align = "center" }) => (
    <Select disabled={disabled} {...(open ? { open: true } : {})}>
      <SelectTrigger size={size}>
        <SelectValue placeholder="选择交易对" />
      </SelectTrigger>
      <SelectContent
        side={side}
        align={align}
        className={`${dsContentSpacing} [&_[data-slot=select-item]+[data-slot=select-item]]:mt-px`}
      >
        <SelectGroup>
          <SelectLabel>永续合约</SelectLabel>
          <SelectItem value="btc-usdt-perp">BTC-USDT</SelectItem>
          <SelectItem value="eth-usdt-perp">ETH-USDT</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>现货</SelectLabel>
          <SelectItem value="btc-usdt-spot">BTC-USDT</SelectItem>
          <SelectItem value="eth-usdt-spot">ETH-USDT</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  ),
};

/** Figma: 308-3734 — 带标签的边框触发器（用基础 SelectTrigger + className 组合） */
export const WithLabel: StoryObj<StoryArgs> = {
  argTypes: selectArgTypes,
  args: {
    size: "default",
    disabled: false,
    open: false,
    side: "bottom",
    align: "center",
  },
  render: ({ size = "default", disabled = false, open, side = "bottom", align = "center" }) => (
    <Select defaultValue="all" disabled={disabled} {...(open ? { open: true } : {})}>
      <SelectTrigger size={size} variant="bordered" hideIcon className="gap-4">
        <span className="text-muted-foreground shrink-0 text-sm">账户</span>
        <span className="flex items-center gap-1">
          <SelectValue />
          <ChevronDownIcon className="text-muted-foreground size-4" />
        </span>
      </SelectTrigger>
      <SelectContent
        side={side}
        align={align}
        className={`${dsContentSpacing} [&_[data-slot=select-item]+[data-slot=select-item]]:mt-px`}
      >
        <SelectItem value="all">全部</SelectItem>
        <SelectItem value="main">主账户</SelectItem>
        <SelectItem value="sub">子账户</SelectItem>
      </SelectContent>
    </Select>
  ),
};

export const FilterSelect: StoryObj = {
  render: () => {
    const [value, setValue] = useState("all");

    return (
      <div className="w-[180px]">
        <Select value={value} onValueChange={setValue}>
          <SelectTrigger variant="bordered" className="w-full gap-3">
            <span className="text-muted-foreground shrink-0 text-sm">类型</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部</SelectItem>
            <SelectItem value="deposit">充值</SelectItem>
            <SelectItem value="withdraw">提现</SelectItem>
          </SelectContent>
        </Select>
      </div>
    );
  },
};

/** Figma: 893-16588 — 输入样式触发器（用基础 SelectTrigger + className 组合） */
export const InputTrigger: StoryObj<StoryArgs> = {
  argTypes: selectArgTypes,
  args: {
    size: "default",
    disabled: false,
    open: false,
    side: "bottom",
    align: "center",
  },
  render: ({ size = "default", disabled = false, open, side = "bottom", align = "center" }) => {
    const [value, setValue] = useState<CoinValue>("btc");
    const coin = COIN_MAP.get(value)!;
    return (
      <div className="w-[276px]">
        <Select
          value={value}
          onValueChange={(v) => setValue(v as CoinValue)}
          disabled={disabled}
          {...(open ? { open: true } : {})}
        >
          <SelectTrigger size={size} variant="filled" hideIcon className="w-full">
            <span className="text-foreground truncate text-sm">交易对</span>
            <span className="flex shrink-0 items-center gap-1">
              <CoinIcon symbol={coin.label} />
              <span className="text-sm">{coin.label}</span>
              <ChevronDownIcon className="text-muted-foreground size-4" />
            </span>
          </SelectTrigger>
          <SelectContent
            side={side}
            align={align}
            className={`${dsContentSpacing} [&_[data-slot=select-item]+[data-slot=select-item]]:mt-px`}
          >
            {COINS.map((c) => (
              <SelectItem key={c.value} value={c.value} textValue={c.label}>
                <CoinIcon symbol={c.label} />
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    );
  },
};
