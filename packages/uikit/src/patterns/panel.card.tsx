import type { ComponentCard } from "../card";
import { Button } from "../ui/button";
import { Panel } from "./panel";

const line = (w: string) => (
  <span className="bg-fill-3 mb-2 block h-3 rounded-full" style={{ width: w }} />
);

export const card: ComponentCard = {
  name: "Panel",
  group: "Patterns",
  height: 200,
  render: () => (
    <div className="grid grid-cols-2 gap-4">
      <Panel
        title="Recent activity"
        actions={
          <Button variant="ghost" size="small">
            View all
          </Button>
        }
      >
        {line("70%")}
        {line("50%")}
        {line("60%")}
      </Panel>
      <Panel>
        {line("65%")}
        {line("45%")}
        {line("55%")}
      </Panel>
    </div>
  ),
};
