import { useState, type JSX, type ReactNode } from "react";

import { createOrderFieldFocusApi, OrderFieldFocusContext } from "./orderFieldFocus";

/** 下单表单的字段聚焦注册表宿主（见 `orderFieldFocus`）。 */
export function OrderFieldFocusProvider({
  children,
}: {
  readonly children: ReactNode;
}): JSX.Element {
  const [api] = useState(createOrderFieldFocusApi);
  return <OrderFieldFocusContext value={api}>{children}</OrderFieldFocusContext>;
}
