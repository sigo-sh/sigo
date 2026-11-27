// Gallery 固定数据（SIGO-136）：不连 core、不连网，截图只依赖这里的字面量。
// 时间相关组件读 GALLERY_NOW；Playwright 另用 page.clock 把页面时钟钉在同一时刻。

/** 页面「现在」：2026-11-20 09:30（Asia/Shanghai）。 */
export const GALLERY_NOW = new Date("2026-11-20T09:30:00+08:00");

export const galleryDate = (day: number) => new Date(2026, 10, day);

export const GALLERY_TERMINALS = [
  { id: "t1", name: "claude · sigo", space: "Sigo", status: "attention", updated: "2 分钟前" },
  { id: "t2", name: "codex · 中继", space: "中继", status: "active", updated: "刚刚" },
  { id: "t3", name: "zsh · herdr", space: "Herdr", status: "done", updated: "1 小时前" },
  { id: "t4", name: "opencode · 文档", space: "文档", status: "idle", updated: "昨天" },
] as const;

export type GalleryTerminal = (typeof GALLERY_TERMINALS)[number];

export const GALLERY_SPACES = ["Sigo", "中继", "Herdr", "文档"] as const;

export const GALLERY_DEVICES = [
  { id: "d1", name: "MacBook Pro", kind: "电脑", lastSeen: "在线" },
  { id: "d2", name: "iPhone", kind: "手机", lastSeen: "3 分钟前" },
  { id: "d3", name: "iPad", kind: "平板", lastSeen: "昨天" },
] as const;

/** 1×1 透明 PNG：AvatarImage 不发网络请求。 */
export const GALLERY_AVATAR_SRC =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

/** 对话视图（ChatThread 画板）的默认消息：文案取自画板脚本。 */
export const GALLERY_CHAT_ENTRIES = [
  { kind: "separator", id: "sep", label: "新对话", time: "10:12" },
  {
    kind: "user",
    id: "u1",
    text: "把 SIGO-13 收尾：合入剩下的子票，跑 check，然后在 Multica 勾验收。",
  },
  {
    kind: "agent",
    id: "a1",
    spans: [
      "SIGO-22 已合入集成分支 ",
      { code: "5a993123" },
      "。Standards 与 Spec 两路 review 并行中。",
    ],
  },
  {
    kind: "tools",
    id: "tools",
    tools: [
      {
        id: "check",
        kind: "command",
        label: "pnpm check",
        // oxlint-disable-next-line sigo/no-emoji-icon -- 夹具模拟 agent 工具调用的输出文字，是内容不是图标。
        summary: "lint ✓ · types ✓ · boundaries ✓ · 412 passed",
        done: true,
      },
      { id: "read", kind: "file", label: "读取", summary: "docs/agents/acceptance.md · 128 行" },
      { id: "think", kind: "thinking", label: "思考 · 12 秒" },
    ],
  },
  {
    kind: "checklist",
    id: "tickets",
    title: "四张子票都已完成：",
    items: [
      { id: "SIGO-19", label: "mobile forms" },
      { id: "SIGO-20", label: "mobile overlays" },
      { id: "SIGO-21", label: "mobile display" },
      { id: "SIGO-22", label: "completeness" },
    ],
  },
  {
    kind: "agent",
    id: "a2",
    spans: [
      "准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。",
    ],
  },
] as const;

/** 请求卡片（RequestCard 画板）：等了 4 分钟、还有 1 个在等你。 */
export const GALLERY_REQUEST = {
  waitedSince: GALLERY_NOW.getTime() - 4 * 60_000,
  now: GALLERY_NOW.getTime(),
  question: "把它们记为「未验证项」并推进 done 吗？",
  others: 1,
} as const;

export const GALLERY_REQUEST_OPTIONS = [
  { key: "1", text: "记为未验证，推进 done" },
  { key: "2", text: "先等我在 Android 上测完" },
  { key: "3", text: "其他回复…" },
] as const;
