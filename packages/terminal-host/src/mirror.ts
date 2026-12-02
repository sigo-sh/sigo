import {
  ALTERNATE_SCREEN_BIT,
  DEFAULT_COLOR,
  RGB_COLOR,
  SCREEN_MODES,
  type ScreenCell,
  type HistoryFrame,
  type HostFrame,
  type ImagePlacement,
  type ScreenCursor,
} from "./frame.ts";

// 渲染端的屏幕镜像（SIGO-179）：应用 Host 的差分帧，按现有渲染器（ghostty-web CanvasRenderer）要的行接口
// 交出格子。不解析 VT；终端模式（应用光标键、鼠标上报、bracketed paste、备用屏）由差分帧里的模式位驱动，
// 现有输入层照常读。React-free、DOM-free，契约测试里同一份镜像当参考镜像用。
// 回看历史（SIGO-181）：历史帧按序号缓存最近的若干行（上限 `historyLimit`，按最近使用淘汰），缓存里没有的行
// 先给空行，并经 `requestHistory` 向 Host 拉一页，页帧到了整屏重画。

/** 现有渲染器要的格子形状（与 ghostty-web `GhosttyCell` 同构）。 */
export interface MirrorCell {
  codepoint: number;
  fg_r: number;
  fg_g: number;
  fg_b: number;
  bg_r: number;
  bg_g: number;
  bg_b: number;
  flags: number;
  width: number;
  hyperlink_id: number;
  grapheme_len: number;
}

/** 解析颜色用的主题色（0xRRGGBB）：默认前景与 16 色调色板；没给的槽位用 xterm 默认值。 */
export interface MirrorColors {
  readonly foreground?: number;
  readonly palette?: readonly number[];
}

const XTERM_16 = [
  0x000000, 0xcd0000, 0x00cd00, 0xcdcd00, 0x0000ee, 0xcd00cd, 0x00cdcd, 0xe5e5e5, 0x7f7f7f,
  0xff0000, 0x00ff00, 0xffff00, 0x5c5cff, 0xff00ff, 0x00ffff, 0xffffff,
];

/** 色立方一个分量的亮度级（xterm：0、95、135、175、215、255）。 */
function cubeStep(value: number): number {
  return value === 0 ? 0 : 55 + value * 40;
}

/** 256 色调色板的 16–255：6×6×6 色立方加 24 级灰（xterm 标准）。 */
function extendedColor(index: number): number {
  if (index >= 232) {
    const level = 8 + (index - 232) * 10;
    return (level << 16) | (level << 8) | level;
  }
  const cube = index - 16;
  return (
    (cubeStep(Math.floor(cube / 36)) << 16) |
    (cubeStep(Math.floor(cube / 6) % 6) << 8) |
    cubeStep(cube % 6)
  );
}

/** 镜像里的一张 kitty 图片（SIGO-193）：RGBA 像素；`sourceWidth`/`sourceHeight` 是原图尺寸（像素可能抽样缩小过）。 */
export interface MirrorImage {
  readonly id: number;
  readonly width: number;
  readonly height: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly rgba: Uint8ClampedArray<ArrayBuffer>;
}

/** 当前屏幕的图片（SIGO-193）：放置的像素按 Host 的格子口径（`cellWidth`×`cellHeight`），渲染端等比换算。 */
export interface MirrorImages {
  readonly complete: boolean;
  readonly cellWidth: number;
  readonly cellHeight: number;
  /** 每次图片或放置变了都换一个新值（视图据此决定要不要重摆）。 */
  readonly version: number;
  readonly placements: readonly (Omit<ImagePlacement, "image"> & { readonly image: MirrorImage })[];
}

/** 构造镜像的选项（都可省；省掉 `requestHistory` 时缓存外的历史行恒为空行）。 */
export interface ScreenMirrorOptions {
  /** 缓存的历史行数上限。 */
  readonly historyLimit?: number;
  /** 向 Host 拉取序号 `first` 起的 `count` 行历史（Host 以页帧回）。 */
  readonly requestHistory?: (first: number, count: number) => void;
}

/** 一次拉取的行数（与 Host 单页上限一致），按它对齐，相邻的空行合成一次请求。 */
export const HISTORY_PAGE_LINES = 256;
const DEFAULT_HISTORY_LIMIT = 5_000;

const BLANK: ScreenCell = { text: "", width: 1, attrs: 0, fg: DEFAULT_COLOR, bg: DEFAULT_COLOR };

function blankLine(cols: number): ScreenCell[] {
  return Array.from({ length: cols }, () => BLANK);
}

export class ScreenMirror {
  #cols: number;
  #rows: number;
  #lines: ScreenCell[][];
  #cursor: ScreenCursor = { x: 0, y: 0, visible: true, style: "block" };
  #modes = 0;
  #kittyKeyboardFlags: number | undefined;
  #awaitingModeSnapshot = false;
  #expectedResumeId: number | null | undefined;
  #title = "";
  readonly #dirty = new Set<number>();
  #full = true;
  #foreground = 0xcccccc;
  #palette: readonly number[] = XTERM_16;
  /** Host 现有历史是 `[#oldest, #end)`；缓存按序号存其中一部分，Map 的顺序即最近使用顺序。 */
  #oldest = 0;
  #end = 0;
  readonly #history = new Map<number, readonly ScreenCell[]>();
  /** 已发出、还没回的拉取（按页对齐的首行序号）。 */
  readonly #requested = new Set<number>();
  readonly #historyLimit: number;
  /** OSC 8 链接目标 ↔ 编号（格子的 `hyperlink_id`，0 = 没有链接）；只增不删，量级很小。 */
  readonly #linkIds = new Map<string, number>();
  readonly #links: string[] = [""];
  /** kitty 图片（SIGO-193）。 */
  readonly #images = new Map<number, MirrorImage>();
  #placements: readonly ImagePlacement[] = [];
  #imageCell = { width: 0, height: 0 };
  #imagesVersion = 0;
  #placementsComplete = false;
  readonly #requestHistory: ((first: number, count: number) => void) | undefined;

  constructor(cols = 1, rows = 1, options: ScreenMirrorOptions = {}) {
    this.#cols = cols;
    this.#rows = rows;
    this.#lines = Array.from({ length: rows }, () => blankLine(cols));
    this.#historyLimit = Math.max(1, options.historyLimit ?? DEFAULT_HISTORY_LIMIT);
    this.#requestHistory = options.requestHistory;
  }

  /**
   * 应用一份帧。尺寸帧清空网格等快照；快照替换整屏；增量替换给出的行；历史帧追加、补页或重来。
   */
  apply(frame: HostFrame): void {
    if (frame.kind === "history") return this.#applyHistory(frame);
    if (frame.kind === "clipboard") return;
    if (frame.kind === "image") {
      this.#placementsComplete = false;
      const { id, width, height, sourceWidth, sourceHeight, rgba } = frame;
      this.#images.set(id, { id, width, height, sourceWidth, sourceHeight, rgba });
      this.#imagesVersion++;
      return;
    }
    if (frame.kind === "placements") {
      // Host 会在收到视图的字格像素后重发放置。前后均已确认无图时，图片层的像素没有变化。
      if (!this.#placementsComplete || this.#placements.length || frame.placements.length)
        this.#imagesVersion++;
      this.#placementsComplete = true;
      this.#placements = frame.placements;
      this.#imageCell = { width: frame.cellWidth, height: frame.cellHeight };
      // 不再被放置引用的图片丢掉（Host 之后重新放置时会重发）。
      for (const id of this.#images.keys())
        if (!frame.placements.some((placement) => placement.image === id)) this.#images.delete(id);
      return;
    }
    if (frame.cols !== this.#cols || frame.rows !== this.#rows) {
      this.#cols = frame.cols;
      this.#rows = frame.rows;
      this.#lines = Array.from({ length: frame.rows }, () => blankLine(frame.cols));
      this.#full = true;
    }
    if (frame.kind === "size" || frame.kind === "snapshot") {
      this.#placementsComplete = false;
      this.#imagesVersion++;
    }
    if (frame.kind === "size") return;
    if (frame.kind === "snapshot") this.#full = true;
    for (const line of frame.lines) {
      this.#lines[line.y] = [...line.cells];
      this.#dirty.add(line.y);
    }
    this.#cursor = frame.cursor;
    const expected = this.#expectedResumeId;
    if (expected === undefined || frame.resumeId === expected) {
      if (frame.kind === "snapshot") this.#awaitingModeSnapshot = false;
      if (!this.#awaitingModeSnapshot) {
        this.#modes = frame.modes;
        this.#kittyKeyboardFlags = frame.kittyKeyboardFlags;
      }
    }
    if (frame.title !== undefined) this.#title = frame.title;
  }

  #applyHistory(frame: HistoryFrame): void {
    if (frame.reset) {
      this.#history.clear();
      this.#requested.clear();
    }
    if (frame.page) this.#requested.delete(frame.first - (frame.first % HISTORY_PAGE_LINES));
    this.#oldest = frame.oldest;
    this.#end = frame.end;
    frame.lines.forEach((cells, index) => {
      const sequence = frame.first + index;
      this.#history.delete(sequence);
      this.#history.set(sequence, cells);
    });
    // Host 已裁掉的行丢掉；超过上限时从最久没用的删起（Map 按插入顺序迭代，读一次就挪到末尾）。
    for (const sequence of this.#history.keys())
      if (sequence < this.#oldest) this.#history.delete(sequence);
    for (const sequence of this.#history.keys()) {
      if (this.#history.size <= this.#historyLimit) break;
      this.#history.delete(sequence);
    }
    // 回看中的画面可能正显示刚到的行（页帧）或被裁掉的行：整屏重画。
    if (frame.page || frame.reset || frame.lines.length) this.#full = true;
  }

  /** 第 `offset` 行历史（0 是最旧的一行）；缓存里没有时为 undefined，并按页发一次拉取。 */
  #historyLine(offset: number): readonly ScreenCell[] | undefined {
    if (this.isAlternateScreen() || offset < 0 || offset >= this.#end - this.#oldest) return;
    const sequence = this.#oldest + offset;
    const cells = this.#history.get(sequence);
    if (cells) {
      this.#history.delete(sequence);
      this.#history.set(sequence, cells);
      return cells;
    }
    const page = sequence - (sequence % HISTORY_PAGE_LINES);
    if (this.#requestHistory && !this.#requested.has(page)) {
      this.#requested.add(page);
      this.#requestHistory(page, HISTORY_PAGE_LINES);
    }
    return undefined;
  }

  /** 格子 `hyperlink_id` 对应的 OSC 8 链接目标（SIGO-193）；0 或不认识的编号为 undefined。 */
  hyperlinkUri(id: number): string | undefined {
    return id > 0 ? this.#links[id] : undefined;
  }

  /** 当前屏幕的 kitty 图片放置（SIGO-193）；像素还没到的放置不给。 */
  images(): MirrorImages {
    const placements = this.#placements.flatMap((placement) => {
      const image = this.#images.get(placement.image);
      return image ? [{ ...placement, image }] : [];
    });
    return {
      cellWidth: this.#imageCell.width,
      cellHeight: this.#imageCell.height,
      version: this.#imagesVersion,
      complete: this.#placementsComplete && placements.length === this.#placements.length,
      placements,
    };
  }

  #linkId(uri: string | undefined): number {
    if (uri === undefined) return 0;
    let id = this.#linkIds.get(uri);
    if (id === undefined) {
      id = this.#links.length;
      this.#links.push(uri);
      this.#linkIds.set(uri, id);
    }
    return id;
  }

  /** 程序设的标题（OSC 0/2）。 */
  get title(): string {
    return this.#title;
  }

  /** 换主题色：格子颜色按来源保存，换色只需整屏重画。 */
  setColors(colors: MirrorColors): void {
    this.#foreground = colors.foreground || 0xcccccc;
    this.#palette = XTERM_16.map((fallback, index) => colors.palette?.[index] || fallback);
    this.#full = true;
  }

  /** 屏幕文字：每行去掉行尾空白，去掉末尾空行（与 core `terminal.read` 的写法对照）。 */
  text(): string {
    const lines = this.#lines.map((cells) =>
      cells
        .filter((cell) => cell.width !== 0)
        .map((cell) => cell.text || " ")
        .join("")
        .trimEnd(),
    );
    while (lines.length && !lines.at(-1)) lines.pop();
    return lines.join("\n");
  }

  #rgb(color: number, fallback: number): number {
    if (color === DEFAULT_COLOR) return fallback;
    if (color >= RGB_COLOR) return color & 0xffffff;
    return color < 16 ? (this.#palette[color] ?? 0) : extendedColor(color);
  }

  #cell(cell: ScreenCell): MirrorCell {
    // 一格就是一个字素簇（Host 按 libghostty-vt 的切分给出），这里要的正是逐码点拆开：首码点与额外码点数。
    // oxlint-disable-next-line typescript/no-misused-spread -- 有意按码点拆，见上。
    const codepoints = cell.text ? [...cell.text] : [];
    const fg = this.#rgb(cell.fg, this.#foreground);
    // 默认底色留 0：渲染器把 0,0,0 当「不画底」，由它自己的主题底色（窗格表面）铺（与 wasm 配置 bgColor: 0 一致）。
    const bg = this.#rgb(cell.bg, 0);
    return {
      codepoint: codepoints[0]?.codePointAt(0) ?? 0,
      fg_r: (fg >> 16) & 0xff,
      fg_g: (fg >> 8) & 0xff,
      fg_b: fg & 0xff,
      bg_r: (bg >> 16) & 0xff,
      bg_g: (bg >> 8) & 0xff,
      bg_b: bg & 0xff,
      flags: cell.attrs,
      width: cell.width,
      hyperlink_id: this.#linkId(cell.link),
      grapheme_len: Math.max(0, codepoints.length - 1),
    };
  }

  // —— 以下是现有终端视图读终端状态用的接口（与 ghostty-web `GhosttyTerminal` 同名同义）——

  /** 镜像不解析 VT：画面只经 {@link apply} 更新。 */
  write(): void {
    throw new Error("屏幕镜像不解析 VT 字节，画面只由 Host 的差分帧更新");
  }

  /** 网格由 Host 的尺寸帧决定；视图跟着改尺寸时这里无事可做。 */
  resize(): void {}

  free(): void {}

  update(): void {}

  get cols(): number {
    return this.#cols;
  }

  getDimensions(): { cols: number; rows: number } {
    return { cols: this.#cols, rows: this.#rows };
  }

  getLine(y: number): MirrorCell[] | null {
    const line = this.#lines[y];
    return line ? line.map((cell) => this.#cell(cell)) : null;
  }

  getViewport(): MirrorCell[] {
    return this.#lines.flatMap((line) => line.map((cell) => this.#cell(cell)));
  }

  getCursor(): { x: number; y: number; visible: boolean } {
    const { x, y, visible } = this.#cursor;
    return { x, y, visible };
  }

  isRowDirty(y: number): boolean {
    return this.#full || this.#dirty.has(y);
  }

  needsFullRedraw(): boolean {
    return this.#full;
  }

  clearDirty(): void {
    this.#full = false;
    this.#dirty.clear();
  }

  getGraphemeString(row: number, col: number): string {
    return this.#lines[row]?.[col]?.text ?? "";
  }

  /** 历史行数（备用屏没有历史，为 0）。 */
  getScrollbackLength(): number {
    return this.isAlternateScreen() ? 0 : this.#end - this.#oldest;
  }

  /** 第 `offset` 行历史（0 是最旧的一行）；还没拉到的行先给空行，到了再整屏重画。 */
  getScrollbackLine(offset: number): MirrorCell[] | null {
    if (offset < 0 || offset >= this.getScrollbackLength()) return null;
    const cells = this.#historyLine(offset) ?? [];
    return Array.from({ length: this.#cols }, (_, col) => this.#cell(cells[col] ?? BLANK));
  }

  /**
   * 第 `offset` 行历史的文字（去行尾空白，与 {@link text} 同写法）；还没拉到时为 undefined 并发起拉取。
   * 复制、搜索与契约测试用。
   */
  scrollbackText(offset: number): string | undefined {
    if (offset < 0 || offset >= this.getScrollbackLength()) return undefined;
    const cells = this.#historyLine(offset);
    return cells && historyLineText(cells);
  }

  /** 只在已到达的历史页中找唯一包含该片段的物理行，不触发拉页或更改搜索会话。 */
  findCachedHistoryRow(fragment: string): number | undefined {
    if (!fragment.trim() || this.isAlternateScreen()) return;
    let found: number | undefined;
    for (const [sequence, cells] of this.#history) {
      if (!historyLineText(cells).includes(fragment)) continue;
      if (found !== undefined) return;
      found = this.rowOfSequence(sequence);
    }
    return found;
  }

  /**
   * 镜像行号（历史 0..长度-1 之后接屏幕行；备用屏只有屏幕行）→ Host 的历史序号（SIGO-192：选区与搜索的坐标）。
   * 与 Host 同一套编号：主屏第 0 行是最旧的历史行，备用屏第 0 行接在主屏历史末尾。
   */
  sequenceOfRow(row: number): number {
    return row + (this.isAlternateScreen() ? this.#end : this.#oldest);
  }

  /** {@link sequenceOfRow} 的反向：Host 的历史序号 → 镜像行号（可能落在镜像之外，调用方自己夹）。 */
  rowOfSequence(sequence: number): number {
    return sequence - (this.isAlternateScreen() ? this.#end : this.#oldest);
  }

  getScrollbackGraphemeString(offset: number, col: number): string {
    return this.#historyLine(offset)?.[col]?.text ?? "";
  }

  getMode(mode: number, isAnsi = false): boolean {
    if (isAnsi) return false;
    const bit = SCREEN_MODES.findIndex((value) => value === mode);
    return bit >= 0 && (this.#modes & (1 << bit)) !== 0;
  }

  isAlternateScreen(): boolean {
    return (this.#modes & ALTERNATE_SCREEN_BIT) !== 0;
  }

  /** 活动屏尚未同步或 Host 未报告时为 undefined。 */
  get kittyKeyboardFlags(): number | undefined {
    return this.#kittyKeyboardFlags;
  }

  /** 订阅暂停或换端口后，迟到的增量不能恢复旧活动屏模式。 */
  invalidateScreenModes(resumeId?: number | null): void {
    this.#awaitingModeSnapshot = true;
    this.#expectedResumeId = resumeId;
    this.#modes = 0;
    this.#kittyKeyboardFlags = undefined;
  }

  get screenModesPending(): boolean {
    return this.#awaitingModeSnapshot;
  }

  hasBracketedPaste(): boolean {
    return this.getMode(2004);
  }

  /** 应答由 core 自己回给程序，镜像从不产生应答。 */
  readResponse(): string | null {
    return null;
  }
}

function historyLineText(cells: readonly ScreenCell[]): string {
  return cells
    .filter((cell) => cell.width !== 0)
    .map((cell) => cell.text || " ")
    .join("")
    .trimEnd();
}
