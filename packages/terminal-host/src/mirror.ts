import {
  ALTERNATE_SCREEN_BIT,
  DEFAULT_COLOR,
  RGB_COLOR,
  SCREEN_MODES,
  type ScreenCell,
  type ScreenCursor,
  type ScreenFrame,
} from "./frame.ts";

// 渲染端的屏幕镜像（SIGO-179）：应用 Host 的差分帧，按现有渲染器（ghostty-web CanvasRenderer）要的行接口
// 交出格子。不解析 VT；终端模式（应用光标键、鼠标上报、bracketed paste、备用屏）由差分帧里的模式位驱动，
// 现有输入层照常读。React-free、DOM-free，契约测试里同一份镜像当参考镜像用。
// 回看历史不在 v1：getScrollbackLength 恒为 0，历史追加帧由 SIGO-181 补。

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
  #title = "";
  readonly #dirty = new Set<number>();
  #full = true;
  #foreground = 0xcccccc;
  #palette: readonly number[] = XTERM_16;

  constructor(cols = 1, rows = 1) {
    this.#cols = cols;
    this.#rows = rows;
    this.#lines = Array.from({ length: rows }, () => blankLine(cols));
  }

  /** 应用一份差分帧。尺寸帧清空网格等快照；快照替换整屏；增量替换给出的行。 */
  apply(frame: ScreenFrame): void {
    if (frame.cols !== this.#cols || frame.rows !== this.#rows) {
      this.#cols = frame.cols;
      this.#rows = frame.rows;
      this.#lines = Array.from({ length: frame.rows }, () => blankLine(frame.cols));
      this.#full = true;
    }
    if (frame.kind === "size") return;
    if (frame.kind === "snapshot") this.#full = true;
    for (const line of frame.lines) {
      this.#lines[line.y] = [...line.cells];
      this.#dirty.add(line.y);
    }
    this.#cursor = frame.cursor;
    this.#modes = frame.modes;
    if (frame.title !== undefined) this.#title = frame.title;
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
      hyperlink_id: 0,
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

  getScrollbackLength(): number {
    return 0;
  }

  getScrollbackLine(): MirrorCell[] | null {
    return null;
  }

  getScrollbackGraphemeString(): string {
    return "";
  }

  getMode(mode: number, isAnsi = false): boolean {
    if (isAnsi) return false;
    const bit = SCREEN_MODES.findIndex((value) => value === mode);
    return bit >= 0 && (this.#modes & (1 << bit)) !== 0;
  }

  isAlternateScreen(): boolean {
    return (this.#modes & ALTERNATE_SCREEN_BIT) !== 0;
  }

  hasBracketedPaste(): boolean {
    return this.getMode(2004);
  }

  /** 应答由 core 自己回给程序，镜像从不产生应答。 */
  readResponse(): string | null {
    return null;
  }
}
