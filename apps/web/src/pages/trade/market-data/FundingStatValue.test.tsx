import { cleanup, render, screen } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { FundingStatValue } from "./FundingStatValue";

describe("FundingStatValue", () => {
  afterEach(cleanup);

  it("分别渲染正 funding 与倒计时文案", () => {
    render(<FundingStatValue fundingRate={new BigNumber("0.000013")} countdownSeconds={2723} />);

    expect(screen.getByText("0.0013%").className).toBe("text-primary");
    expect(screen.getByText("00:45:23").classList.contains("text-foreground")).toBe(true);
    expect(screen.getByText("00:45:23").classList.contains("ml-2.5")).toBe(true);
    expect(screen.getByText("00:45:23").textContent).toBe("00:45:23");
  });

  it("分别渲染负 funding 与倒计时文案", () => {
    render(<FundingStatValue fundingRate={new BigNumber("-0.000013")} countdownSeconds={2723} />);

    expect(screen.getByText("-0.0013%").className).toBe("text-primary");
    expect(screen.getByText("00:45:23").classList.contains("text-foreground")).toBe(true);
    expect(screen.getByText("00:45:23").classList.contains("ml-2.5")).toBe(true);
  });

  it("零 funding 与零秒倒计时均保留有效值", () => {
    const { container } = render(
      <FundingStatValue fundingRate={new BigNumber(0)} countdownSeconds={0} />,
    );

    expect(screen.getByText("0.0000%").className).toBe("text-primary");
    expect(screen.getByText("00:00:00").classList.contains("text-foreground")).toBe(true);
    expect(screen.getByText("00:00:00").classList.contains("ml-2.5")).toBe(true);
    expect(container.textContent).toBe("0.0000%00:00:00");
  });

  it.each([-1, NaN, Infinity, -Infinity])("非法倒计时 %s 保留占位", (countdownSeconds) => {
    const { container } = render(
      <FundingStatValue
        fundingRate={new BigNumber("0.000013")}
        countdownSeconds={countdownSeconds}
      />,
    );

    expect(container.textContent).toBe("0.0013%--:--:--");
  });

  it("funding 尚未到达时只展示缺省值", () => {
    const { container } = render(
      <FundingStatValue fundingRate={undefined} countdownSeconds={2723} />,
    );

    expect(container.textContent).toBe("—");
    expect(screen.getByText("—")).toBeTruthy();
  });
});
