import { ChevronRightIcon, WalletIcon } from "lucide-react";

import type { ComponentCard } from "../card";
import { Button } from "./button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "./item";

const variants = ["default", "outline", "muted"] as const;
const sizes = ["default", "sm"] as const;

export const card: ComponentCard = {
  name: "Item",
  group: "Display",
  height: 544,
  render: () => (
    <div className="flex flex-wrap gap-8">
      <div className="flex w-96 flex-col gap-3">
        {variants.flatMap((variant) =>
          sizes.map((size) => (
            <Item key={`${variant}-${size}`} variant={variant} size={size}>
              <ItemMedia variant="icon">
                <WalletIcon />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>
                  {variant} / {size}
                </ItemTitle>
                <ItemDescription>Supporting description text.</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button size="small" variant="outline">
                  Open
                </Button>
              </ItemActions>
            </Item>
          )),
        )}
      </div>
      <ItemGroup className="w-96">
        <Item>
          <ItemContent>
            <ItemTitle>Agent wallet</ItemTitle>
            <ItemDescription>Approved</ItemDescription>
          </ItemContent>
          <ChevronRightIcon className="text-muted-foreground size-4" />
        </Item>
        <ItemSeparator />
        <Item>
          <ItemContent>
            <ItemTitle>Builder fee</ItemTitle>
            <ItemDescription>0.01%</ItemDescription>
          </ItemContent>
          <ChevronRightIcon className="text-muted-foreground size-4" />
        </Item>
      </ItemGroup>
    </div>
  ),
};
