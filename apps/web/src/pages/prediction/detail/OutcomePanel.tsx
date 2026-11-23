import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import type { DetailOutcomeRow } from "@sigla/prediction";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { BinaryOrderBook } from "./trading/BinaryOrderBook";

/**
 * 展开某个 outcome 行后露出的三 tab 面板（设计稿 `WXDOutcomePanel`）。
 *
 * Order Book 已实装（真 CLOB ladder）；Graph / Resolution 仍是占位空壳——各自单独一票。
 * 刻意不做的（PRD §Out of Scope）：`Maker Rebate` / `Rewards` chip、粒度（step）选择器。
 */
export function OutcomePanel({
  panelId,
  outcome,
}: {
  readonly panelId: string;
  readonly outcome: DetailOutcomeRow;
}): ReactElement {
  return (
    <div id={panelId} className="pb-4">
      <Tabs defaultValue="book">
        <TabsList variant="third" className="gap-2 px-[18px] pb-1">
          <TabsTrigger value="book" className="font-bold">
            <Trans>Order Book</Trans>
          </TabsTrigger>
          <TabsTrigger value="graph" className="font-bold">
            <Trans>Graph</Trans>
          </TabsTrigger>
          <TabsTrigger value="resolution" className="font-bold">
            <Trans>Resolution</Trans>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="book">
          <BinaryOrderBook
            yes={outcome.yes}
            no={outcome.no}
            conditionId={outcome.conditionId}
            isYesNo={outcome.isYesNo}
          />
        </TabsContent>
        <TabsContent value="graph">
          <TabPlaceholder />
        </TabsContent>
        <TabsContent value="resolution">
          <TabPlaceholder />
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** 未实装 tab 的空壳：只占位、不出假数据，也不出「敬请期待」式的假承诺。 */
function TabPlaceholder(): ReactElement {
  return <div className="min-h-[120px]" />;
}
