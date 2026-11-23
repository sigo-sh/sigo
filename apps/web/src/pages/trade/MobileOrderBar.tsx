/**
 * MobileOrderBar —— 移动端交易页底部常驻下单入口（ADR-0021）。
 *
 * 底部 fixed 一对 Buy/Sell：点击 `presetOrderSide` 预选方向 + 开 vaul drawer，
 * drawer 内复用 AccountSummaryView（账户摘要 + Deposit/Withdraw）+ PerpsOrderForm
 * （原样，自带提交按钮）。本组件是 app/trade 薄壳装配，不写任何下单业务逻辑。
 *
 * 下架市场（`tradable=false`，SIGLA-863）HL 不再接受任何新订单：Buy/Sell 换成单颗 Account，
 * drawer 只留账户摘要（compact 布局里账户摘要只有这一个入口，不能随下单入口一起消失）。
 */
import { useState } from "react";
import { Trans } from "@lingui/react/macro";
import { WalletCards } from "lucide-react";

import type { OrderSide } from "@sigla/perps";
import { presetOrderSide } from "@sigla/perps/shell";
import { Button } from "@sigla/uikit/ui/button";
import { BuyButton, SellButton } from "@sigla/uikit/ui/buy-sell-button";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@sigla/uikit/ui/drawer";

import { AccountSummaryView } from "./market-data/AccountSummaryView";
import { LiveStrategyHintBinding } from "./order-form/LiveStrategyHint";
import { PerpsOrderForm } from "./order-form/PerpsOrderForm";

interface MobileOrderBarProps {
  disabled?: boolean;
  /** false = 下架市场：只给账户摘要入口，不给任何下单入口。 */
  tradable?: boolean;
  onDeposit: () => void;
  onInternalTransfer: () => void;
  onWithdraw: () => void;
}

export function MobileOrderBar({
  disabled = false,
  tradable = true,
  onDeposit,
  onInternalTransfer,
  onWithdraw,
}: MobileOrderBarProps) {
  const [open, setOpen] = useState(false);

  const openWith = (side: OrderSide) => {
    presetOrderSide(side);
    setOpen(true);
  };

  return (
    <>
      {/* 贴在全局 footer 之上而非视口底：footer 首位是 HL 连接状态指示（SIGLA-1086），不能被盖住；
          H5 无 footer，变量缺省 0 即回到视口底。 */}
      <div className="bg-card fixed inset-x-0 bottom-0 z-30 grid grid-cols-2 gap-2 border-t px-3 pt-2 pb-[calc(env(safe-area-inset-bottom)+8px)]">
        {tradable ? (
          <>
            <BuyButton
              type="button"
              disabled={disabled}
              data-testid="mobile-open-buy"
              onClick={() => {
                openWith("buy");
              }}
            >
              <Trans>Buy / Long</Trans>
            </BuyButton>
            <SellButton
              type="button"
              disabled={disabled}
              data-testid="mobile-open-sell"
              onClick={() => {
                openWith("sell");
              }}
            >
              <Trans>Sell / Short</Trans>
            </SellButton>
          </>
        ) : (
          <Button
            type="button"
            variant="secondary"
            leftIcon={<WalletCards />}
            className="col-span-2"
            data-testid="mobile-open-account"
            onClick={() => {
              setOpen(true);
            }}
          >
            <Trans>Account</Trans>
          </Button>
        )}
      </div>

      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent className="max-h-[90vh]">
          <DrawerHeader className="pb-2">
            <DrawerTitle>
              {tradable ? <Trans>Place Order</Trans> : <Trans>Account</Trans>}
            </DrawerTitle>
            <DrawerDescription className="sr-only">
              {tradable ? (
                <Trans>Perpetuals order form</Trans>
              ) : (
                <Trans>Perpetuals account summary and funding actions</Trans>
              )}
            </DrawerDescription>
          </DrawerHeader>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
            <AccountSummaryView
              onDeposit={onDeposit}
              onInternalTransfer={onInternalTransfer}
              onWithdraw={onWithdraw}
            />
            {tradable && (
              <>
                <LiveStrategyHintBinding />
                <PerpsOrderForm />
              </>
            )}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
