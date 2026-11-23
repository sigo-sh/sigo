import { ChevronsUpDownIcon } from "lucide-react";

import type { ComponentCard } from "../card";
import { Button } from "./button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./collapsible";

export const card: ComponentCard = {
  name: "Collapsible",
  group: "Display",
  height: 220,
  render: () => (
    <Collapsible defaultOpen className="w-80">
      <div className="flex items-center justify-between">
        <span className="type-body font-medium">3 advanced settings</span>
        <CollapsibleTrigger asChild>
          <Button variant="ghost" size="small" iconOnly aria-label="Toggle">
            <ChevronsUpDownIcon />
          </Button>
        </CollapsibleTrigger>
      </div>
      <div className="type-body rounded-control border-border mt-2 border px-3 py-2">Slippage</div>
      <CollapsibleContent className="mt-2 flex flex-col gap-2">
        <div className="type-body rounded-control border-border border px-3 py-2">Reduce only</div>
        <div className="type-body rounded-control border-border border px-3 py-2">Post only</div>
      </CollapsibleContent>
    </Collapsible>
  ),
};
