/**
 * 扁平排版封装件：字重全 400、正文 12px，层级交给颜色。
 *
 * 只在基础组件外面叠一层 className，**不改基础组件本体**。几何（高度 / 内距 / 圆角）
 * 仍由基础组件的 `size` / `variant` 决定，这里只管字号 / 行高 / 字重。
 *
 * Herdbeat 当前只有 Button / Badge 这两个基础组件；Berth 原文件里依赖
 * Select / DropdownMenu / Tabs / ToggleGroup / NumberField / InputGroup / Dialog /
 * AlertDialog 的封装等 HERD-16 / HERD-17 落地后再补，避免跨票提前建文件。
 */
import type { ComponentProps } from "react";

import { cn } from "./lib/utils.js";
import { Badge } from "./badge.js";
import { Button } from "./button.js";

/** 单元素：直接压字号 / 行高 / 字重（twMerge 让它压过基础组件 size 档里的同类 utility）。 */
const FLAT_TEXT_CLASS = "text-label leading-4 font-normal";

export function FlatButton({ className, ...props }: ComponentProps<typeof Button>) {
  return <Button className={cn(FLAT_TEXT_CLASS, className)} {...props} />;
}

export function FlatBadge({ className, ...props }: ComponentProps<typeof Badge>) {
  return <Badge className={cn(FLAT_TEXT_CLASS, className)} {...props} />;
}
