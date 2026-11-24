import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ChartContainer } from "./chart.tsx";

describe("ChartContainer", () => {
  it("给每个 series 写 light / dark CSS 变量，并把图表挂进容器", () => {
    const { container } = render(
      <ChartContainer
        id="terminals"
        config={{
          local: { label: "Local", color: "var(--chart-1)" },
          remote: { label: "Remote", theme: { light: "#111111", dark: "#eeeeee" } },
          unlabeled: { label: "No color" },
        }}
      >
        <div data-testid="plot" />
      </ChartContainer>,
    );

    const root = container.querySelector("[data-slot=chart]");
    expect(root?.getAttribute("data-chart")).toBe("chart-terminals");
    const style = container.querySelector("style")?.textContent ?? "";
    expect(style).toContain("--color-local: var(--chart-1);");
    expect(style).toContain("--color-remote: #111111;");
    expect(style).toContain(".dark [data-chart=chart-terminals]");
    expect(style).toContain("--color-remote: #eeeeee;");
    expect(style).not.toContain("--color-unlabeled");
  });

  it("没有颜色配置时不注入 style", () => {
    const { container } = render(
      <ChartContainer config={{ local: { label: "Local" } }}>
        <div />
      </ChartContainer>,
    );
    expect(container.querySelector("style")).toBeNull();
  });
});
