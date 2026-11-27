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
