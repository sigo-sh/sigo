// @vitest-environment jsdom
/**
 * PositionCoinButton：持仓行 Coin 单元格的可点击切币按钮（纯展示，ADR-0018）。
 * 测行为：渲染 coin 文字、点击触发 onSelect、可访问的 button 语义（键盘可达 + 读屏名）。
 * 方向色 / hover / cursor 属视觉，靠跑应用验，不断 Tailwind 类名。
 */
import { afterEach, expect, it, vi } from "vitest";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { PositionCoinButton } from "./PositionCoinButton";

afterEach(cleanup);

it("渲染出 coin displayName 文字", () => {
  render(<PositionCoinButton displayName="ETH-USDC" isLong={true} onSelect={vi.fn()} />);

  expect(screen.getByText("ETH-USDC")).toBeTruthy();
});

it("点击触发 onSelect", () => {
  const onSelect = vi.fn();
  render(<PositionCoinButton displayName="ETH-USDC" isLong={true} onSelect={onSelect} />);

  fireEvent.click(screen.getByText("ETH-USDC"));

  expect(onSelect).toHaveBeenCalledTimes(1);
});

it("是个 accessible name 为 'Switch to {displayName}' 的 button（键盘可达 + 读屏语义）", () => {
  render(<PositionCoinButton displayName="ETH-USDC" isLong={true} onSelect={vi.fn()} />);

  expect(screen.getByRole("button", { name: "Switch to ETH-USDC" })).toBeTruthy();
});
