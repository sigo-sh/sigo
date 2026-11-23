import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpAssetLogoIdentity, type AssetLogoState } from "@sigla/asset-branding";

import { AssetLogo } from "./AssetLogo";

let logoState: AssetLogoState;

vi.mock("./useAssetLogo", () => ({
  useAssetLogo: () => logoState,
}));

const identity = perpAssetLogoIdentity("mainnet", "BTC");

describe("AssetLogo", () => {
  beforeEach(() => {
    logoState = { status: "loading" };
  });

  it("加载中只显示中性占位，不显示字母 fallback", () => {
    const { container } = render(
      <AssetLogo identity={identity} size={24} fallback={<span>BT</span>} />,
    );

    expect(screen.queryByText("BT")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
  });

  it("图片加载后显示真实 icon", () => {
    logoState = { status: "ready", url: "https://assets.sigla.pro/btc-ready.png" };
    const { container } = render(
      <AssetLogo identity={identity} size={24} fallback={<span>BT</span>} />,
    );
    const image = container.querySelector("img");

    expect(image).not.toBeNull();
    expect(screen.queryByText("BT")).toBeNull();
    expect(image?.style.opacity).toBe("0");
    fireEvent.load(image!);
    expect(image?.style.opacity).toBe("1");
  });

  it.each<AssetLogoState>([{ status: "missing" }, { status: "error" }])(
    "$status 时显示字母 fallback",
    (state) => {
      logoState = state;
      render(<AssetLogo identity={identity} size={24} fallback={<span>BT</span>} />);

      expect(screen.getByText("BT")).not.toBeNull();
    },
  );

  it("图片加载失败后显示字母 fallback", () => {
    logoState = { status: "ready", url: "https://assets.sigla.pro/btc-failed.png" };
    const { container } = render(
      <AssetLogo identity={identity} size={24} fallback={<span>BT</span>} />,
    );

    fireEvent.error(container.querySelector("img")!);
    expect(screen.getByText("BT")).not.toBeNull();
  });
});
