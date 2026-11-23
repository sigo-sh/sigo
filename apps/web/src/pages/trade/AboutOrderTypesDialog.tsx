/**
 * `AboutOrderTypesDialog` —— Pro▾ 末项「Learn More」打开的订单类型说明弹窗（对齐官方站内
 * 「About Order Types」）。perps / spot 两个下单面共用：每种可用类型一个 tab，默认选中当前类型；
 * 正文与行尾 ⓘ 同源（`ORDER_TYPE_HELP`，Chase 追加 `ChaseLifecycleDescription`），底部外链官方文档。
 */
import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { ExternalLink } from "lucide-react";

import { Dialog, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent, FlatTabsList } from "@sigla/uikit/ui/flat";
import { Tabs, TabsContent, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { ChaseLifecycleDescription } from "@/layout/chase/ChaseLifecycleDescription";

import { ORDER_TYPE_HELP, ORDER_TYPES_DOC_URL, type OrderTypeHelpKey } from "./orderTypeHelp";

export interface AboutOrderTypeEntry {
  readonly type: OrderTypeHelpKey;
  /** 该下单面自己的 i18n 标签，与 tab 行 / Pro 下拉同名。 */
  readonly label: string;
}

export function AboutOrderTypesDialog({
  open,
  onOpenChange,
  orderTypes,
  currentType,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 该下单面实际提供的类型，顺序即 tab 顺序（与 tab 行 / 下拉一致）。 */
  readonly orderTypes: ReadonlyArray<AboutOrderTypeEntry>;
  readonly currentType: OrderTypeHelpKey;
}): JSX.Element {
  const { i18n } = useLingui();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent size="lg" data-testid="about-order-types">
        <DialogHeader>
          <DialogTitle>
            <Trans>About Order Types</Trans>
          </DialogTitle>
        </DialogHeader>
        {/* 关闭即卸载，defaultValue 每次打开都回到当前类型 */}
        <Tabs orientation="vertical" defaultValue={currentType} className="gap-4">
          <FlatTabsList variant="line" className="shrink-0 items-stretch">
            {orderTypes.map(({ type, label }) => (
              <TabsTrigger key={type} value={type} data-testid={`about-order-type-${type}`}>
                {label}
              </TabsTrigger>
            ))}
          </FlatTabsList>
          {orderTypes.map(({ type, label }) => (
            <TabsContent key={type} value={type} className="text-body-lg flex flex-col gap-2">
              <h3 className="text-foreground font-medium">{label}</h3>
              <p>{i18n._(ORDER_TYPE_HELP[type])}</p>
              {type === "chase" ? <ChaseLifecycleDescription /> : null}
            </TabsContent>
          ))}
        </Tabs>
        <a
          href={ORDER_TYPES_DOC_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="about-order-types-docs"
          className="text-muted-foreground hover:text-foreground text-label inline-flex w-fit items-center gap-1 underline"
        >
          <Trans>Read the order types docs</Trans>
          <ExternalLink className="size-3" aria-hidden="true" />
        </a>
      </FlatDialogContent>
    </Dialog>
  );
}
