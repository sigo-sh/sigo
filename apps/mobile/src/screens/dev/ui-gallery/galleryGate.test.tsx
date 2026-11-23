import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isGalleryVisible } from "./galleryGate";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View" }));
vi.mock("../../../ui", () => ({ Screen: "Screen", LoadingPanel: "LoadingPanel" }));
vi.mock("expo-router", () => ({
  Redirect: ({ href }: { href: string }) => createElement("Marker", { id: `redirect:${href}` }),
}));
vi.mock("./GalleryListScreen", () => ({
  GalleryListScreen: () => createElement("Marker", { id: "gallery-list" }),
}));
vi.mock("./GalleryComponentScreen", () => ({
  GalleryComponentScreen: () => createElement("Marker", { id: "gallery-component" }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** 按构建期网络重新求值路由模块（字面量三元在模块求值期定死，与 release 内联同一时点）。 */
async function renderRoutes(network: string): Promise<string[]> {
  vi.stubEnv("EXPO_PUBLIC_HL_NETWORK", network);
  vi.resetModules();
  const { UiGalleryComponentRoute, UiGalleryListRoute } = await import("./UiGalleryRoutes");
  const outputs: string[] = [];
  for (const Route of [UiGalleryListRoute, UiGalleryComponentRoute]) {
    const renderer = createRoot();
    await act(async () => renderer.render(<Route />));
    const [marker] = renderer.container.queryAll((node) => node.type === "Marker");
    outputs.push(String(marker?.props.id));
    await act(async () => renderer.unmount());
  }
  return outputs;
}

describe("Gallery 可见性 = 构建期网络（ADR-0185 决策 7）", () => {
  it("isGalleryVisible：只有 testnet 可见", () => {
    expect(isGalleryVisible("testnet")).toBe(true);
    expect(isGalleryVisible("mainnet")).toBe(false);
    expect(isGalleryVisible(undefined)).toBe(false);
    expect(isGalleryVisible("")).toBe(false);
  });

  it("testnet：两条路由懒加载真屏", async () => {
    expect(await renderRoutes("testnet")).toEqual(["gallery-list", "gallery-component"]);
  });

  it("mainnet：两条路由都重定向首页（与 isGalleryVisible 同义）", async () => {
    expect(isGalleryVisible("mainnet")).toBe(false);
    expect(await renderRoutes("mainnet")).toEqual(["redirect:/", "redirect:/"]);
  });
});

// vitest 不跑 metro 常量折叠，上面两条只证「判据对」；产物剔除靠源码形态，这里钉住形态
// （同 `percentSliderMath.test.ts` 的源码形态守卫）。产物实测证据见 SIGLA-1592 comment。
describe("mainnet 产物剔除的源码形态（ADR-0185 决策 7）", () => {
  const source = readFileSync(resolve(import.meta.dirname, "UiGalleryRoutes.tsx"), "utf8");

  it("两个 Gallery 屏只经字面量 testnet 三元里的 import() 进包", () => {
    const lazyImports = source.match(
      /process\.env\.EXPO_PUBLIC_HL_NETWORK === "testnet"\s*\?\s*lazy\(\(\) =>\s*import\("\.\/Gallery(List|Component)Screen"\)/g,
    );
    expect(lazyImports).toHaveLength(2);
  });

  it("不静态 import Gallery 屏或 ui/gallery 门", () => {
    expect(source).not.toMatch(/^import[^;]*from "\.\/Gallery(List|Component)Screen"/m);
    expect(source).not.toMatch(/ui\/gallery/);
  });
});
