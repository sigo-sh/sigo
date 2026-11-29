/**
 * 开发悬浮面板的分区登记表（SIGO-176 建的共享骨架）。React-free。
 *
 * 后续票往面板追加内容只调 `registerDevHudSection`，不另建面板：
 *
 * ```ts
 * registerDevHudSection({
 *   id: "host",
 *   title: "Host",
 *   order: 0,
 *   rows: () => [{ label: "版本", value: `${host.version} · ghostty ${host.ghostty}` }],
 * });
 * ```
 *
 * 面板打开时每 250ms 调一次各分区的 `rows()`，`rows()` 要便宜、无副作用；面板关闭时从不调用，
 * 登记本身没有开销，所以可以在模块加载或连接建立时直接登记，用返回的函数注销。
 */

export interface DevHudRow {
  readonly label: string;
  readonly value: string;
}

export interface DevHudSection {
  /** 唯一标识；同 id 再登记会替换旧的。 */
  readonly id: string;
  readonly title: string;
  /** 从小到大排；内置分区：按键延迟 10，长帧 20。缺省 100。 */
  readonly order?: number;
  /** 同一分区内 `label` 不重复。 */
  readonly rows: () => readonly DevHudRow[];
}

const sections = new Map<string, DevHudSection>();

export function registerDevHudSection(section: DevHudSection): () => void {
  sections.set(section.id, section);
  return () => {
    if (sections.get(section.id) === section) sections.delete(section.id);
  };
}

/** 当前分区按 `order` 排好，每个分区的行当场读出。 */
export function readDevHudSections() {
  return [...sections.values()]
    .sort((left, right) => (left.order ?? 100) - (right.order ?? 100))
    .map((section) => ({ id: section.id, title: section.title, rows: section.rows() }));
}
