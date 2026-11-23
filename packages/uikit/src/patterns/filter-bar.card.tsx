import type { ComponentCard } from "../card";
import { Input } from "../ui/input";
import { FilterBar, FilterBarItem } from "./filter-bar";

const FILTERS = ["Favorites", "All", "Crypto", "TradFi", "Spot", "Outcomes"];

const noop = () => undefined;

export const card: ComponentCard = {
  name: "FilterBar",
  group: "Patterns",
  height: 140,
  render: () => (
    <div className="flex flex-col gap-4">
      <FilterBar aria-label="Market filter" value="All" onValueChange={noop}>
        {FILTERS.map((f) => (
          <FilterBarItem key={f} value={f}>
            {f}
          </FilterBarItem>
        ))}
      </FilterBar>
      <FilterBar
        aria-label="Market filter with search"
        value="Crypto"
        onValueChange={noop}
        end={
          <div className="w-55">
            <Input size="sm" placeholder="Search markets" aria-label="Search markets" />
          </div>
        }
      >
        {FILTERS.map((f) => (
          <FilterBarItem key={f} value={f}>
            {f}
          </FilterBarItem>
        ))}
      </FilterBar>
    </div>
  ),
};
