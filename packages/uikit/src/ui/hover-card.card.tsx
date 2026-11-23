import { Stage, type ComponentCard } from "../card";
import { Button } from "./button";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "./hover-card";

export const card: ComponentCard = {
  name: "HoverCard",
  group: "Overlays",
  height: 280,
  render: () => (
    <Stage width={640} height={240}>
      <div className="absolute inset-0 flex items-start justify-center pt-6">
        <HoverCard open>
          <HoverCardTrigger asChild>
            <Button variant="link">@sigla</Button>
          </HoverCardTrigger>
          <HoverCardContent avoidCollisions={false}>
            <div className="flex flex-col gap-1">
              <span className="type-body-lg font-medium">Sigla</span>
              <span className="type-label text-muted-foreground">
                Personal AI trading agent on Hyperliquid.
              </span>
            </div>
          </HoverCardContent>
        </HoverCard>
      </div>
    </Stage>
  ),
};
