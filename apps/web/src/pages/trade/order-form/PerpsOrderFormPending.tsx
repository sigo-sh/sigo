/**
 * PerpsOrderFormPending —— 下单票尚未就绪（market 未解析）时的下单卡。
 *
 * 「market 还没解析出来」是交易页的合法过渡态（兜底重定向落地 / 切到解析不出的 coin / runtime
 * 换实例），卡片照常铺开、控件全 disabled（SIGLA-1087）。不读任何 market 派生：精度 / tick 只能
 * 来自 market，缺它时禁止编默认值；也不挂下单票，故不存在任何提交路径。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { BuyButton } from "@sigla/uikit/ui/buy-sell-button";
import { FlatNumberField } from "@sigla/uikit/ui/flat";

const noop = (): void => undefined;

export function PerpsOrderFormPending(): JSX.Element {
  const { t } = useLingui();
  return (
    <div
      className="text-label flex flex-col gap-3 leading-4"
      data-testid="create-order-panel-pending"
      aria-busy="true"
    >
      <FlatNumberField
        layout="inline"
        size="md"
        label={t`Price (USDC)`}
        testid="price-input"
        value=""
        placeholder="—"
        disabled
        clearable={false}
        onChange={noop}
      />
      <FlatNumberField
        layout="inline"
        size="md"
        label={t({ message: "Size", context: "order-quantity" })}
        testid="size-input"
        value=""
        placeholder="—"
        disabled
        clearable={false}
        onChange={noop}
      />
      <BuyButton type="button" size="large" data-testid="submit-order" disabled>
        <Trans>Place Order</Trans>
      </BuyButton>
    </div>
  );
}
