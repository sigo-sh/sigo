import { Inbox } from "lucide-react";

import type { ComponentCard } from "../card";
import { Button } from "../ui/button";
import { EmptyState } from "./empty-state";

export const card: ComponentCard = {
  name: "EmptyState",
  group: "Patterns",
  height: 260,
  render: () => (
    <div className="grid grid-cols-2 gap-4">
      <div className="rounded-container border-border flex h-[212px] flex-col justify-center border">
        <EmptyState
          icon={<Inbox />}
          action={
            <Button variant="secondary" size="small">
              Go to Trade
            </Button>
          }
        >
          No open positions yet.
        </EmptyState>
      </div>
      <div className="rounded-container border-border flex h-[212px] flex-col justify-center border">
        <EmptyState>Nothing to show here.</EmptyState>
      </div>
    </div>
  ),
};
