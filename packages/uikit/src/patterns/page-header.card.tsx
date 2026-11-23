import type { ComponentCard } from "../card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { FilterBar, FilterBarItem } from "./filter-bar";
import { PageHeader } from "./page-header";

const surface = "overflow-hidden rounded-surface bg-card ring-1 ring-card-edge";

const noop = () => undefined;

export const card: ComponentCard = {
  name: "PageHeader",
  group: "Patterns",
  height: 300,
  render: () => (
    <div className="flex flex-col gap-4">
      <div className={surface}>
        <PageHeader
          title="Markets"
          actions={
            <>
              <Button variant="ghost" size="small">
                Customize
              </Button>
              <Button size="small">Deposit</Button>
            </>
          }
          toolbar={
            <FilterBar
              aria-label="Market filter"
              value="All"
              onValueChange={noop}
              end={
                <div className="w-55">
                  <Input size="sm" placeholder="Search markets" aria-label="Search markets" />
                </div>
              }
            >
              {["Favorites", "All", "Crypto", "TradFi", "Spot"].map((f) => (
                <FilterBarItem key={f} value={f}>
                  {f}
                </FilterBarItem>
              ))}
            </FilterBar>
          }
        />
      </div>
      <div className={surface}>
        <PageHeader
          title="Momentum scout"
          subtitle="Routine · every 4h · next run in 1h 12m"
          leading={<span className="bg-fill size-7 rounded-full" />}
          actions={
            <Button variant="outline" size="small">
              Pause
            </Button>
          }
        />
      </div>
    </div>
  ),
};
