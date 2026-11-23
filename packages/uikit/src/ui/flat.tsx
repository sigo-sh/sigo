/**
 * 扁平排版封装件（jojo 稿 `https://github.com/berthlab/berth/tree/design-legacy-final/docs/design-system/jojo/trade`）：字重全 400、正文 12px，层级交给颜色。
 *
 * 只在基础组件外面叠一层 className，**不改基础组件本体**——`ui/button`、`ui/dialog` 等保持
 * vendored 原样，上游升级不丢改动、不冲突。几何（高度 / 内距 / 圆角）仍由基础组件的
 * `size` / `variant` 决定，这里只管字号 / 行高 / 字重。
 *
 * 复合件（Tabs / 菜单 / Dialog / InputGroup / NumberField）的字写在子件上，外层用 `data-slot`
 * 后代选择器命中：选择器至少比子件自身的 utility 高一档特异性，所以不靠产物顺序定胜负。
 * Tabs 的 trade / secondary 变体用 `group-data-*` 写字号（特异性 0,2,0），这里多挂一个
 * `[data-state]` 抬到 0,3,0。
 */
import type { ComponentProps } from "react";

import { cn } from "@sigla/uikit/lib/utils";
import { AlertDialogContent } from "@sigla/uikit/ui/alert-dialog";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import { DialogContent } from "@sigla/uikit/ui/dialog";
import { DropdownMenuContent } from "@sigla/uikit/ui/dropdown-menu";
import { InputGroup } from "@sigla/uikit/ui/input-group";
import { NumberField, type NumberFieldProps } from "@sigla/uikit/ui/number-field";
import { SelectContent, SelectTrigger } from "@sigla/uikit/ui/select";
import { TabsList } from "@sigla/uikit/ui/tabs";
import { ToggleGroup } from "@sigla/uikit/ui/toggle-group";

/** 单元素：直接压字号 / 行高 / 字重（twMerge 让它压过基础组件 size 档里的同类 utility）。 */
const FLAT_TEXT_CLASS = "text-label leading-4 font-normal";

/** 浮层行（select / dropdown 各类 item、label、sub-trigger）：12 / 16、上下 2px、选中也不加粗。 */
const FLAT_MENU_CLASS = [
  "[&_[data-slot$=-item]]:my-0.5 [&_[data-slot$=-item]]:text-label [&_[data-slot$=-item]]:leading-4 [&_[data-slot$=-item]]:font-normal",
  "[&_[data-slot$=-item][data-state=checked]]:font-normal [&_[data-slot$=-item][data-selected]]:font-normal",
  "[&_[data-slot$=-label]]:text-label [&_[data-slot$=-sub-trigger]]:text-label [&_[data-slot$=-sub-trigger]]:font-normal",
].join(" ");

/** toggle-group 项：12 / 400，选中也不加粗（text 变体选中带 semibold）。 */
const FLAT_TOGGLE_GROUP_CLASS =
  "[&_[data-slot=toggle-group-item]]:text-label [&_[data-slot=toggle-group-item]]:font-normal [&_[data-slot=toggle-group-item][data-state=on]]:font-normal";

const FLAT_TABS_CLASS =
  "[&_[data-slot=tabs-trigger][data-state]]:text-label [&_[data-slot=tabs-trigger][data-state]]:font-normal";

/** 值用无衬线（不走等宽），label 回 12 / 400。 */
const FLAT_NUMBER_FIELD_CLASS =
  "[&_input]:font-sans [&_input]:text-label [&_input]:font-normal [&_[data-slot=field-label]]:text-label [&_[data-slot=field-label]]:font-normal";

const FLAT_INPUT_GROUP_CLASS = [
  "[&_[data-slot=input-group-control]]:text-label [&_[data-slot=input-group-control]]:leading-4",
  "[&_[data-slot=input-group-addon]]:text-label [&_[data-slot=input-group-addon]]:font-normal [&_[data-slot=input-group-addon]_span]:text-label",
  "[&_[data-slot=button]]:text-label [&_[data-slot=button]]:font-normal",
].join(" ");

/** 标题 20 / 27 / 400、描述 12 / 20；Footer CTA 不压字，走 DialogFooter 默认 14 / 500。 */
const FLAT_DIALOG_CLASS = [
  "[&_[data-slot=dialog-title]]:text-headline [&_[data-slot=dialog-title]]:leading-6.75 [&_[data-slot=dialog-title]]:font-normal",
  "[&_[data-slot=dialog-description]]:text-label [&_[data-slot=dialog-description]]:leading-5",
].join(" ");

const FLAT_ALERT_DIALOG_CLASS = [
  "[&_[data-slot=alert-dialog-title]]:text-headline [&_[data-slot=alert-dialog-title]]:leading-6.75 [&_[data-slot=alert-dialog-title]]:font-normal",
  "[&_[data-slot=alert-dialog-description]]:text-label [&_[data-slot=alert-dialog-description]]:leading-5",
].join(" ");

export function FlatButton({ className, ...props }: ComponentProps<typeof Button>) {
  return <Button className={cn(FLAT_TEXT_CLASS, className)} {...props} />;
}

export function FlatBuyButton({ className, ...props }: ComponentProps<typeof BuyButton>) {
  return <BuyButton className={cn(FLAT_TEXT_CLASS, className)} {...props} />;
}

export function FlatSellButton({ className, ...props }: ComponentProps<typeof SellButton>) {
  return <SellButton className={cn(FLAT_TEXT_CLASS, className)} {...props} />;
}

export function FlatBadge({ className, ...props }: ComponentProps<typeof Badge>) {
  return <Badge className={cn(FLAT_TEXT_CLASS, className)} {...props} />;
}

export function FlatSelectTrigger({ className, ...props }: ComponentProps<typeof SelectTrigger>) {
  return <SelectTrigger className={cn("text-label font-normal", className)} {...props} />;
}

export function FlatSelectContent({ className, ...props }: ComponentProps<typeof SelectContent>) {
  return <SelectContent className={cn(FLAT_MENU_CLASS, className)} {...props} />;
}

export function FlatDropdownMenuContent({
  className,
  ...props
}: ComponentProps<typeof DropdownMenuContent>) {
  return <DropdownMenuContent className={cn(FLAT_MENU_CLASS, className)} {...props} />;
}

export function FlatTabsList({ className, ...props }: ComponentProps<typeof TabsList>) {
  return <TabsList className={cn(FLAT_TABS_CLASS, className)} {...props} />;
}

export function FlatToggleGroup({ className, ...props }: ComponentProps<typeof ToggleGroup>) {
  return <ToggleGroup className={cn(FLAT_TOGGLE_GROUP_CLASS, className)} {...props} />;
}

export function FlatNumberField({ className, ...props }: NumberFieldProps) {
  return <NumberField className={cn(FLAT_NUMBER_FIELD_CLASS, className)} {...props} />;
}

export function FlatInputGroup({ className, ...props }: ComponentProps<typeof InputGroup>) {
  return <InputGroup className={cn(FLAT_INPUT_GROUP_CLASS, className)} {...props} />;
}

export function FlatDialogContent({ className, ...props }: ComponentProps<typeof DialogContent>) {
  return <DialogContent className={cn(FLAT_DIALOG_CLASS, className)} {...props} />;
}

export function FlatAlertDialogContent({
  className,
  ...props
}: ComponentProps<typeof AlertDialogContent>) {
  return <AlertDialogContent className={cn(FLAT_ALERT_DIALOG_CLASS, className)} {...props} />;
}
