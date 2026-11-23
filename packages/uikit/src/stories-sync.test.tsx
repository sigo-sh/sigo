/// <reference types="vite/client" />
// Story 同步闸：`src/ui` 与 `src/patterns` 每个模块都必须有同名 story，新增组件没写 story 即红。
//   · 无可渲染外观的模块进 `STORY_EXEMPT_MODULES`，写理由——唯一的豁免口，没有「先欠着」的待办表
//   · 另把每个 story 真渲染一遍：story 坏了在这里红，不必等到 Storybook 里点进去才发现
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ComponentType } from "react";
import { composeStories, type Meta } from "@storybook/react-vite";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));

// jsdom 没实现这两个：cmdk 挂载时调 scrollIntoView，embla 挂载时建 IntersectionObserver
Element.prototype.scrollIntoView = () => undefined;
vi.stubGlobal(
  "IntersectionObserver",
  class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  },
);

/** 模块名 → 豁免理由 */
const STORY_EXEMPT_MODULES: Readonly<Record<string, string>> = {
  direction: "RTL 方向 provider + hook，无可摆放的视觉",
  "locale-provider": "locale provider + hook，无可摆放的视觉",
  "modal-stack-store": "弹层栈状态 store，无 UI",
  "portal-container": "浮层挂载点 provider，无可摆放的视觉",
};

/** 没有对应 src 模块的 story → 理由 */
const STANDALONE_STORIES: Readonly<Record<string, string>> = {
  color: "展示颜色 token，不对应组件",
  templates: "页面模板，声明在 patterns/templates.card.tsx，没有同名模块",
};

const MODULE_FILE = /^(?!index\.)(.+?)\.tsx?$/;
const NON_MODULE_FILE = /\.(test|card)\.tsx?$/;

function listModules(dir: string): string[] {
  return readdirSync(join(SRC, dir)).flatMap((file) => {
    if (NON_MODULE_FILE.test(file)) return [];
    const name = MODULE_FILE.exec(file)?.[1];
    return name ? [name] : [];
  });
}

type StoryModule = { default: Meta } & Record<string, unknown>;

const storyModules = import.meta.glob<StoryModule>("../stories/*.stories.tsx", { eager: true });
const storyNameOf = (path: string) => path.replace(/^.*\/|\.stories\.tsx$/g, "");
const storyNames = new Set(Object.keys(storyModules).map(storyNameOf));
const modules = [...listModules("ui"), ...listModules("patterns")];

describe("story 同步闸", () => {
  it("每个模块都有同名 story，或在豁免名单里", () => {
    const missing = modules.filter((m) => !storyNames.has(m) && !(m in STORY_EXEMPT_MODULES));
    expect(missing).toEqual([]);
  });

  it("没有孤儿 story（模块已删或已改名）", () => {
    const moduleSet = new Set(modules);
    const orphans = [...storyNames].filter((s) => !moduleSet.has(s) && !(s in STANDALONE_STORIES));
    expect(orphans).toEqual([]);
  });

  it("豁免名单每条都有理由，指向存在的模块，且该模块确实没有 story", () => {
    for (const [name, reason] of Object.entries(STORY_EXEMPT_MODULES)) {
      expect(reason.trim().length, name).toBeGreaterThan(0);
      expect(modules, name).toContain(name);
      expect(storyNames.has(name), name).toBe(false);
    }
  });

  it("独立 story 名单每条都有理由，且 story 确实存在", () => {
    for (const [name, reason] of Object.entries(STANDALONE_STORIES)) {
      expect(reason.trim().length, name).toBeGreaterThan(0);
      expect(storyNames.has(name), name).toBe(true);
    }
  });
});

describe("每个 story 都能渲染", () => {
  afterEach(cleanup);

  const cases = Object.entries(storyModules).flatMap(([path, module]) =>
    Object.entries(composeStories(module) as Record<string, ComponentType>).map(
      ([exportName, Story]) => ({ id: `${storyNameOf(path)}/${exportName}`, Story }),
    ),
  );

  it.each(cases)("$id", ({ Story }) => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Story />)).not.toThrow();
    consoleError.mockRestore();
  });
});
