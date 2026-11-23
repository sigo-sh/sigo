/**
 * 预设 smoke：证明 @sigla/vitest-config 把 feature 包裸跑 vitest 默认会缺的两件事补齐了，
 * 各自对应 .scratch/unit-test-infra/PRD.md 根因表里的一类此前会炸的真因。
 *
 * - 根因 #3：babel lingui-macro pass 把 @lingui/react/macro 的 <Trans> 展开成运行时组件
 *   （没展开则导出 undefined → "Element type is invalid"；macro 仅对 JSX 用法生效，故须真渲染）。
 * - 根因 #1：jsdom 默认不挂 localStorage，zustand persist store setState 触发 setItem 会炸。
 * - 外加三个 jsdom DOM stub 各自可用。
 */
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { Trans } from "@lingui/react/macro";
import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

beforeAll(() => {
  // 空 catalog + source-text-as-id（ADR-0020）→ <Trans> 回退源文本本身。
  i18n.load("en", {});
  i18n.activate("en");
});

describe("@sigla/vitest-config 预设", () => {
  it("根因 #3：lingui-macro babel pass 已接 —— <Trans> 渲染出源文案", () => {
    render(
      <I18nProvider i18n={i18n}>
        <Trans>Preset macro works</Trans>
      </I18nProvider>,
    );
    // 若 babel pass 缺失，<Trans> 展开为 undefined，render 会先抛 "Element type is invalid"。
    expect(screen.getByText("Preset macro works")).toBeTruthy();
  });

  it("根因 #1：zustand persist setState 经 localStorage stub 真实落盘（非裸 setItem）", () => {
    const useStore = create(
      persist<{ n: number }>(() => ({ n: 0 }), {
        name: "preset-smoke-persist",
        storage: createJSONStorage(() => localStorage),
      }),
    );
    useStore.setState({ n: 5 });
    expect(useStore.getState().n).toBe(5);
    // persist 中间件已把状态写进 stub storage —— 此前这步因 localStorage 为 undefined 而炸。
    expect(localStorage.getItem("preset-smoke-persist")).toContain("5");
  });
});

describe("dom project（jsdom）", () => {
  it("`.test.tsx` 落 dom project，有 document", () => {
    expect(typeof document).toBe("object");
    expect(document.body).toBeTruthy();
  });
});

describe("jsdom setup stub", () => {
  it("localStorage 存根可往返读写", () => {
    localStorage.setItem("k", "v");
    expect(localStorage.getItem("k")).toBe("v");
    localStorage.removeItem("k");
    expect(localStorage.getItem("k")).toBeNull();
  });

  it("matchMedia 存根返回桌面端 false", () => {
    expect(typeof window.matchMedia).toBe("function");
    expect(window.matchMedia("(max-width: 768px)").matches).toBe(false);
  });

  it("ResizeObserver 存根可构造", () => {
    expect(typeof ResizeObserver).toBe("function");
    const ro = new ResizeObserver(() => undefined);
    expect(() => {
      ro.observe(document.body);
      ro.disconnect();
    }).not.toThrow();
  });
});
