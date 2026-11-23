/**
 * `OptionsRow` —— perps 限价类 TIF 绑定：ticket 的 tif 读写 + 共用 `TimeInForceSelect` 呈现。
 */
import type { JSX } from "react";

import { useOrderTicketSelection } from "@sigla/perps";

import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";
import { TimeInForceSelect } from "../../TimeInForceSelect";

export function OptionsRow(): JSX.Element {
  const { ticket } = usePerpsOrderTicketContext();
  const fields = useOrderTicketSelection(ticket, (view) => ({ tif: view.fields.tif }));

  return (
    // 稿：靠右贴 Reduce Only 同行（触发器自带 ml-auto）
    <TimeInForceSelect
      value={fields.tif}
      testId="tif-select"
      onChange={(timeInForce) => ticket.dispatch({ type: "setTimeInForce", timeInForce })}
    />
  );
}
