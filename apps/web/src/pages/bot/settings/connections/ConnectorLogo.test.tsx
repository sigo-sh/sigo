// 连接器标：官方原色、Notion 跟前景色、自加 MCP 是插头、未知 id 用标题首个字素。默认装饰。
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConnectorLogo } from "./ConnectorLogo";

function fills(container: HTMLElement): string[] {
  return [...container.querySelectorAll("path")].map((path) => path.getAttribute("fill") ?? "");
}

describe("ConnectorLogo", () => {
  it("Gmail 用官方原色，标本身撑满行内尺寸，没有底块", () => {
    const view = render(<ConnectorLogo connectorId="gmail" title="Gmail" />);
    const plate = view.container.querySelector("span");
    const svg = view.container.querySelector("svg");
    expect(plate?.className).not.toContain("bg-fill-2");
    expect(svg?.getAttribute("width")).toBe("22");
    expect(fills(view.container)).toContain("#4285f4");
  });

  it("Notion 跟前景色", () => {
    const view = render(<ConnectorLogo connectorId="notion" title="Notion" />);
    expect(fills(view.container)).toEqual(["currentColor"]);
  });

  it("Hyperliquid 用页眉标，跟前景色，没有蓝底", () => {
    const view = render(<ConnectorLogo connectorId="hl" title="Hyperliquid" />);
    const svg = view.container.querySelector("svg");
    expect(fills(view.container)).toEqual(["currentColor"]);
    expect(svg?.getAttribute("viewBox")).toBe("0 0 36 26");
    expect(svg?.getAttribute("width")).toBe("24");
  });

  it("自加 MCP 用插头，不用标题首字", () => {
    const connected = render(<ConnectorLogo connectorId="mcp_docs" title="Docs" />);
    const add = render(<ConnectorLogo kind="custom-mcp" />);
    expect(connected.container.querySelector(".lucide-plug")).toBeTruthy();
    expect(add.container.querySelector(".lucide-plug")).toBeTruthy();
    expect(connected.container.textContent).not.toContain("D");
  });

  it("未知 connector 用标题的首个字素", () => {
    const view = render(<ConnectorLogo connectorId="acme" title="Éclair" />);
    expect(view.container.textContent).toBe("É");
    expect(view.container.querySelector("svg")).toBeNull();
  });

  it("默认不进读屏", () => {
    const silent = render(<ConnectorLogo connectorId="gmail" title="Gmail" />);
    expect(silent.container.querySelector("[aria-hidden='true']")).toBeTruthy();
    const named = render(<ConnectorLogo connectorId="gmail" title="Gmail" label="Gmail" />);
    expect(named.container.querySelector("[aria-label='Gmail']")).toBeTruthy();
  });
});
