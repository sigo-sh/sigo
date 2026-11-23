import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StatTile, StatTileGroup } from "./stat-tile";

describe("StatTile", () => {
  it("标签是术语、大数与副值是它的定义", () => {
    render(
      <StatTileGroup>
        <StatTile label="Account value" value="$24,816.03" change="+$412.80 (1.69%)" tone="long" />
      </StatTileGroup>,
    );

    expect(screen.getByRole("term").textContent).toBe("Account value");
    const definitions = screen.getAllByRole("definition").map((d) => d.textContent);
    expect(definitions).toEqual(["$24,816.03", "+$412.80 (1.69%)"]);
  });

  it("副值按 tone 上涨跌色，缺省 muted", () => {
    render(
      <StatTileGroup>
        <StatTile label="PnL" value="-$12" change="-1.2%" tone="short" />
        <StatTile label="Margin" value="$6,102" change="24.6% of equity" />
      </StatTileGroup>,
    );

    expect(screen.getByText("-1.2%").className).toContain("text-short");
    expect(screen.getByText("24.6% of equity").className).toContain("text-muted-foreground");
  });

  it("primary 档大数用 display-lg（单屏唯一主数），缺省 display-sm", () => {
    render(
      <StatTileGroup>
        <StatTile label="Account value" value="$1" size="primary" />
        <StatTile label="Volume" value="$2" />
      </StatTileGroup>,
    );

    expect(screen.getByText("$1").className).toContain("text-display-lg");
    expect(screen.getByText("$2").className).toContain("text-display-sm");
  });
});
