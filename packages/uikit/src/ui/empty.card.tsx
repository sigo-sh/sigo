import { InboxIcon } from "lucide-react";

import type { ComponentCard } from "../card";
import { Button } from "./button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./empty";

export const card: ComponentCard = {
  name: "Empty",
  group: "Display",
  height: 320,
  render: () => (
    <div className="flex flex-wrap gap-6">
      <Empty className="border-border w-96 border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <InboxIcon />
          </EmptyMedia>
          <EmptyTitle>No open orders</EmptyTitle>
          <EmptyDescription>Orders you place will show up here.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="small">Place order</Button>
        </EmptyContent>
      </Empty>
      <Empty className="border-border w-96 border">
        <EmptyHeader>
          <EmptyTitle>Nothing here yet</EmptyTitle>
          <EmptyDescription>Title and description only.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </div>
  ),
};
