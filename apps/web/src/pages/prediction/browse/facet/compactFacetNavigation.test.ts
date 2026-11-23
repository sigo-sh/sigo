import {
  Activity,
  CloudRain,
  Coins,
  Thermometer,
  ThermometerSnowflake,
  ThermometerSun,
  Wind,
} from "lucide-react";
import { describe, expect, it } from "vitest";

import { projectCompactFacetNavigation } from "./compactFacetNavigation";
import type { FacetSidebarGroup, FacetSidebarItem } from "./FacetSidebar";

function item(slug: string, children?: readonly FacetSidebarItem[]): FacetSidebarItem {
  return {
    slug,
    label: slug,
    icon: Coins,
    count: "1",
    ...(children ? { children } : {}),
  };
}

describe("projectCompactFacetNavigation", () => {
  it("默认 rail 只取 curated 顺序中的前四个顶层 facet", () => {
    const groups: readonly FacetSidebarGroup[] = [
      { items: [item("one"), item("two")] },
      { items: [item("three"), item("four"), item("five")] },
    ];

    const projection = projectCompactFacetNavigation(groups, undefined);

    expect(projection.railItems.map(({ slug }) => slug)).toEqual(["one", "two", "three", "four"]);
    expect(
      projection.menuGroups.map((group) => group.items.map(({ item: menuItem }) => menuItem.slug)),
    ).toEqual([["five"]]);
  });

  it("隐藏 active 紧邻 More 前提升且不在菜单重复", () => {
    const groups: readonly FacetSidebarGroup[] = [
      { items: [item("one"), item("two"), item("three"), item("four"), item("five")] },
    ];

    const projection = projectCompactFacetNavigation(groups, "five");

    expect(projection.railItems.map(({ slug }) => slug)).toEqual([
      "one",
      "two",
      "three",
      "four",
      "five",
    ]);
    expect(projection.menuGroups).toEqual([]);
  });

  it("weather 顶层在 rail 时，More 仍以父级标题承载未提升的子项", () => {
    const highTemperature: FacetSidebarItem = {
      slug: "high-temperature",
      label: "High Temp",
      icon: ThermometerSun,
      count: "8",
    };
    const lowTemperature: FacetSidebarItem = {
      slug: "low-temperature",
      label: "Low Temp",
      icon: ThermometerSnowflake,
      count: "4",
    };
    const groups: readonly FacetSidebarGroup[] = [
      {
        items: [
          {
            slug: "temperature",
            label: "Temperature",
            icon: Thermometer,
            count: "12",
            children: [highTemperature, lowTemperature],
          },
          { slug: "precipitation", label: "Precipitation", icon: CloudRain, count: "3" },
          { slug: "global", label: "Global", icon: Activity, count: "4" },
          { slug: "tornadoes", label: "Tornadoes", icon: Wind, count: "2" },
          { slug: "hurricanes", label: "Hurricanes", icon: Wind, count: "5" },
        ],
      },
    ];

    const projection = projectCompactFacetNavigation(groups, "high-temperature");

    expect(projection.railItems.map(({ slug }) => slug)).toEqual([
      "temperature",
      "precipitation",
      "global",
      "tornadoes",
      "high-temperature",
    ]);
    expect(projection.menuGroups).toEqual([
      {
        items: [
          {
            item: expect.objectContaining({ slug: "temperature" }),
            selectable: false,
            children: [
              {
                item: expect.objectContaining({ slug: "low-temperature" }),
                selectable: true,
                children: [],
              },
            ],
          },
          {
            item: expect.objectContaining({ slug: "hurricanes" }),
            selectable: true,
            children: [],
          },
        ],
      },
    ]);
  });

  it("crypto 的剩余项保持原分组与组内顺序", () => {
    const groups: readonly FacetSidebarGroup[] = [
      { items: [item("5M"), item("15M"), item("1H"), item("4h"), item("daily")] },
      { items: [item("bitcoin"), item("ethereum")] },
      { items: [item("pre-market")] },
    ];

    const projection = projectCompactFacetNavigation(groups, undefined);

    expect(
      projection.menuGroups.map((group) => group.items.map(({ item: menuItem }) => menuItem.slug)),
    ).toEqual([["daily"], ["bitcoin", "ethereum"], ["pre-market"]]);
  });
});
