import { describe, expect, test } from "vitest";

import type { Board } from "./boards.ts";
import { planFixtures } from "./fixture-plan.ts";
import type { BoardEntry } from "./manifest.ts";

const board: Board = {
  name: "ChatThread",
  file: "ChatThread.dc.html",
  title: "组件 · 对话",
  group: "共享组件",
  axes: [{ name: "requestMode", options: ["keys", "options"] }],
  themes: ["dark", "light"],
  size: { width: 640, height: 620 },
};

const entry = (fixture: string): BoardEntry => ({
  board: "ChatThread",
  state: { requestMode: "keys|options" },
  platform: "desktop",
  target: { component: "apps/web/src/ui/chat-thread.tsx#ChatThread" },
  fixture,
  status: "implemented",
  deviations: [],
});

describe("fixture 对照清单", () => {
  test("gallery 记录按状态 × 主题展开成自动对照行", () => {
    const rows = planFixtures([board], [entry("gallery:chat-thread")], {
      galleryOrigin: "http://127.0.0.1:4321/",
    });
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        kind: "auto",
        url: "http://127.0.0.1:4321/gallery.html?entry=chat-thread&theme=dark",
        selector: '[data-gallery-state="requestMode=keys"] > div',
        theme: "dark",
        boardShot: "docs/design/export/ChatThread/requestMode-keys.dark.png",
      }),
    );
  });

  test("Gallery 服务器地址和用例类记录列成手动清单", () => {
    const rows = planFixtures([board], [entry("e2e:tooling/tests/chat.spec.ts#对话")]);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        kind: "manual",
        note: "Playwright 用例「对话」跑通后截图",
        command:
          "pnpm exec playwright test --config tooling/tests/playwright.config.ts 'tooling/tests/chat.spec.ts' -g '对话'",
      }),
    );
    const gallery = planFixtures([board], [entry("gallery:chat-thread")]);
    expect(gallery[0]).toEqual(
      expect.objectContaining({
        kind: "manual",
        note: "Gallery 页 chat-thread 需要先启动 Gallery 服务器（--gallery-origin）",
      }),
    );
  });
});
