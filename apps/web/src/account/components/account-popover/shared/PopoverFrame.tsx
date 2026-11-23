/**
 * PopoverFrame — 账户入口 popover 外壳，所有连上态 CTA 共用。
 *
 * 基于 @sigla/uikit `Popover`（Radix）：负责 trigger 视觉（截断地址 + 状态点）、content
 * 容器、所有连上态共享的「账户身份」行（头像 + 截断地址 + 钱包类型 + copy / explorer），以及
 * 最底部的菜单行列表（调用方的 `menu` 行 → `footer` 登出，分隔线之后，jojo 稿
 * Trade.dc.html:92-129）。业务文案 + 操作由调用方在 children 内渲染。点击外部关闭 / caret 翻转
 * （data-state）/ 关闭即卸载 children / 浮层定位与层叠均由 Radix 提供。
 *
 * 身份展示：trigger 标签显示截断地址；popover 内统一露出账户身份地址（截断显示，hover title 看全址，
 * 可复制，含 WrongRole 报错态，消灭「报错时看不到地址」盲区）。钱包类型取 master 签名器的展示名
 *（`SessionWallet.label`，纯展示，如「Sigla App」）。
 */
import { useState, type ReactNode } from "react";
import CopyToClipboard from "react-copy-to-clipboard";
import { useLingui } from "@lingui/react/macro";
import { ChevronDown, Copy, ExternalLink, Wallet } from "lucide-react";

import { shortenAddress, type Address } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { FlatButton } from "@sigla/uikit/ui/flat";
import { Popover, PopoverContent, PopoverTrigger } from "@sigla/uikit/ui/popover";
import { Separator } from "@sigla/uikit/ui/separator";
import { useToast } from "@sigla/uikit/ui/sonner";

import { platformRuntime } from "@/boot/platformRuntime";
import { useHyperliquidAuth } from "@/platform/auth";

import { useAccountPopoverSlots } from "../AccountPopoverSlots";

export type StatusDot = "green" | "yellow" | "red" | "none";

const STATUS_DOT_CLASS: Record<Exclude<StatusDot, "none">, string> = {
  green: "bg-long",
  yellow: "bg-primary",
  red: "bg-short",
};

/**
 * 底部菜单行（Settings / 导出钱包 / Log out）：配 `FlatButton variant="ghost" size="sm"`，
 * 整行 32 高、左对齐、图标 14（稿:127-128）。
 */
export const POPOVER_MENU_ROW_CLASS = "h-8 w-full justify-start gap-2 rounded-control px-2 py-0";

/** 身份行右侧的小图标按钮（copy / explorer）：24 见方、muted，hover 回前景。 */
const IDENTITY_ACTION_CLASS = "text-muted-foreground hover:text-foreground size-6 rounded-control";

interface Props {
  address?: Address;
  statusDot?: StatusDot;
  triggerClassName?: string;
  contentClassName?: string;
  children: ReactNode;
  /** 分隔线后菜单列表的首几行（如 Settings）。 */
  menu?: ReactNode;
  /** 菜单列表最底一行（登出）。 */
  footer?: ReactNode;
}

export function PopoverFrame({
  address,
  statusDot = "none",
  triggerClassName,
  contentClassName,
  children,
  menu,
  footer,
}: Props) {
  const { t } = useLingui();
  const { masterWallet } = useHyperliquidAuth();
  const { toast } = useToast();
  // React Compiler 已开，不手动 memo（CLAUDE.md React 硬规则）。
  const copySuccess = () => toast.show("Copied");

  const slots = useAccountPopoverSlots();
  const [open, setOpen] = useState(false);
  const triggerLabel = shortenAddress(address);
  const walletLabel = masterWallet?.label ?? "";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {slots.trigger ?? (
          <FlatButton
            type="button"
            variant="secondary"
            size="small"
            data-testid="account-popover-trigger"
            className={cn(
              "hover:bg-fill data-[state=open]:bg-fill ml-1 h-7 gap-1.5 px-2.5 data-[state=open]:[&_.caret]:rotate-180",
              triggerClassName,
            )}
          >
            {statusDot !== "none" && (
              <span
                className={cn("inline-block size-1.5 rounded-full", STATUS_DOT_CLASS[statusDot])}
                aria-hidden
              />
            )}
            <span className="max-w-40 truncate">{triggerLabel}</span>
            <ChevronDown className="caret size-3 origin-center transition-transform" />
          </FlatButton>
        )}
      </PopoverTrigger>
      <PopoverContent
        // 菜单里的路由链接点了就收起（客户端跳转不会卸载 popover）。
        onClickCapture={(event) => {
          const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
          const opensInPlace = link && link.target !== "_blank" && !event.metaKey && !event.ctrlKey;
          if (opensInPlace) setOpen(false);
        }}
        side={slots.side ?? "bottom"}
        align={slots.align ?? "end"}
        className={cn("flex w-70 flex-col gap-3", contentClassName)}
      >
        {address && (
          <div className="flex items-center gap-2.5" data-testid="account-popover-address">
            <span
              aria-hidden
              className="bg-fill-2 text-foreground flex size-8 shrink-0 items-center justify-center rounded-full"
            >
              <Wallet className="size-4" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                title={address}
                className="text-foreground text-body-lg truncate leading-5 font-medium tabular-nums"
              >
                {shortenAddress(address)}
              </span>
              <span className="text-muted-foreground text-label leading-4">{walletLabel}</span>
            </div>
            <div className="flex gap-0.5">
              <CopyToClipboard text={address} onCopy={copySuccess}>
                <Button
                  type="button"
                  variant="ghost"
                  size="small"
                  iconOnly
                  aria-label={t`Copy address`}
                  title={t`Copy address`}
                  className={IDENTITY_ACTION_CLASS}
                  data-testid="account-popover-address-copy"
                >
                  <Copy className="size-3.5" />
                </Button>
              </CopyToClipboard>
              <Button
                asChild
                variant="ghost"
                size="small"
                iconOnly
                className={IDENTITY_ACTION_CLASS}
              >
                <a
                  href={platformRuntime.network.getExplorerAddressUrl(address)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t`View on explorer`}
                  title={t`View on explorer`}
                  data-testid="account-popover-address-explorer"
                >
                  <ExternalLink className="size-3.5" />
                </a>
              </Button>
            </div>
          </div>
        )}
        {children}
        <Separator />
        <div className="-my-1 flex flex-col gap-0.5">
          {slots.leadingMenu}
          {menu}
          {slots.extraMenu}
          {footer}
        </div>
      </PopoverContent>
    </Popover>
  );
}
