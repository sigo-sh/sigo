import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StatTile, StatTileGroup } from "./stat-tile.tsx";

describe("StatTile", () => {
  it("标签是术语、大数与副值是它的定义", () => {
    render(
      <StatTileGroup>
        <StatTile label="Open terminals" value="4" change="2 running" tone="success" />
      </StatTileGroup>,
    );

    expect(screen.getByRole("term").textContent).toBe("Open terminals");
    const definitions = screen.getAllByRole("definition").map((d) => d.textContent);
    expect(definitions).toEqual(["4", "2 running"]);
  });

  it("副值按 tone 取状态色，缺省 muted", () => {
    render(
      <StatTileGroup>
        <StatTile label="Errors" value="1" change="+1" tone="destructive" />
        <StatTile label="Uptime" value="99.9%" change="last 7 days" />
      </StatTileGroup>,
    );

    expect(screen.getByText("+1").className).toContain("text-destructive");
    expect(screen.getByText("last 7 days").className).toContain("text-muted-foreground");
  });

  it("primary 档大数用 display-lg，缺省 display-sm", () => {
    render(
      <StatTileGroup>
        <StatTile label="Primary" value="1" size="primary" />
        <StatTile label="Secondary" value="2" />
      </StatTileGroup>,
    );

    expect(screen.getByText("1").className).toContain("text-display-lg");
    expect(screen.getByText("2").className).toContain("text-display-sm");
  });
});
