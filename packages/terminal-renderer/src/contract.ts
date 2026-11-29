import { z } from "zod";

// 主线程 ↔ 渲染 Worker 的消息（结构化克隆，两头都按外部输入校验）。React-free、DOM 类型只在运行时判断。
// 主线程：init 交出画布（OffscreenCanvas 转移），canvas 换画布，look 推外观，frame 转交 Host 的差分帧（ArrayBuffer 转移），
// localFonts 交来经 queryLocalFonts 读出的本机字体文件（ArrayBuffer 转移，SIGO-184）。
// overlay 推交互图层（SIGO-185）。
// Worker：ready / unavailable（没有 WebGPU 或 wasm 未构建，调用方回退到现有渲染器）/ error（坏帧等终态错误）
// / rendered（开了 report 时每画一帧报一次耗时，性能门禁与开发面板用）。

const rgb: z.ZodNumber = z.number().int().min(0).max(0xffffff);

/** 一条 @font-face：Worker 有自己的字体集，页面里随包的 Web 字体要在 Worker 里再登记一次。 */
const fontFaceSchema: z.ZodObject<
  {
    family: z.ZodString;
    source: z.ZodString;
    weight: z.ZodOptional<z.ZodString>;
    style: z.ZodOptional<z.ZodString>;
    stretch: z.ZodOptional<z.ZodString>;
    unicodeRange: z.ZodOptional<z.ZodString>;
  },
  z.core.$strict
> = z.strictObject({
  family: z.string().min(1),
  /** CSS `src` 描述符，url() 已解析成绝对地址。 */
  source: z.string().min(1),
  weight: z.string().optional(),
  style: z.string().optional(),
  stretch: z.string().optional(),
  unicodeRange: z.string().optional(),
});
export type RendererFontFace = z.infer<typeof fontFaceSchema>;

export const RENDERER_CURSOR_STYLES = ["block", "bar", "underline"] as const;

const lookSchema: z.ZodObject<
  {
    cellWidth: z.ZodNumber;
    cellHeight: z.ZodNumber;
    baseline: z.ZodNumber;
    dpr: z.ZodNumber;
    fontFamily: z.ZodString;
    fontSize: z.ZodNumber;
    foreground: z.ZodNumber;
    background: z.ZodNumber;
    cursor: z.ZodNumber;
    palette: z.ZodArray<z.ZodNumber>;
    cursorStyle: z.ZodEnum<{ block: "block"; bar: "bar"; underline: "underline" }>;
    focused: z.ZodBoolean;
    cursorBlink: z.ZodBoolean;
    selectionBackground: z.ZodNumber;
    selectionForeground: z.ZodNumber;
    fonts: z.ZodArray<typeof fontFaceSchema>;
  },
  z.core.$strict
> = z.strictObject({
  /** 格子度量（CSS 像素，与现有渲染器 getMetrics 同义）。 */
  cellWidth: z.number().positive().max(512),
  cellHeight: z.number().positive().max(512),
  baseline: z.number().min(0).max(512),
  dpr: z.number().positive().max(8),
  fontFamily: z.string().min(1),
  fontSize: z.number().positive().max(256),
  /** 0xRRGGBB：默认前景、窗格底色、光标色、16 色调色板。 */
  foreground: rgb,
  background: rgb,
  cursor: rgb,
  palette: z.array(rgb).length(16),
  cursorStyle: z.enum(RENDERER_CURSOR_STYLES),
  focused: z.boolean(),
  /** 光标闪烁：Worker 自己按 530ms 切亮暗，只重画光标（SIGO-185）。 */
  cursorBlink: z.boolean(),
  selectionBackground: rgb,
  selectionForeground: rgb,
  fonts: z.array(fontFaceSchema).max(64),
});
/** Worker 画一个窗格要的外观。 */
export type RendererLook = z.infer<typeof lookSchema>;

/** 本机字体文件的上限（单个）：再大的（整套 CJK 字体集合）不进 Worker，交给浏览器字体栈画。 */
export const LOCAL_FONT_MAX_BYTES: number = 32 * 1024 * 1024;

const offscreenCanvas = z.custom<OffscreenCanvas>(
  (value) => typeof OffscreenCanvas !== "undefined" && value instanceof OffscreenCanvas,
  "须为 OffscreenCanvas",
);
const arrayBuffer = z.custom<ArrayBuffer>(
  (value) => value instanceof ArrayBuffer,
  "须为 ArrayBuffer",
);

/** 一个本机字体文件：族名、样式（1 粗体、2 斜体）与字节。 */
const localFontSchema: z.ZodObject<
  { family: z.ZodString; style: z.ZodNumber; data: z.ZodCustom<ArrayBuffer> },
  z.core.$strict
> = z.strictObject({
  family: z.string().min(1).max(256),
  style: z.number().int().min(0).max(3),
  data: arrayBuffer.refine(
    (buffer) => buffer.byteLength > 0 && buffer.byteLength <= LOCAL_FONT_MAX_BYTES,
    "字体文件为空或过大",
  ),
});
export type RendererLocalFont = z.infer<typeof localFontSchema>;
const uint32Array = z.custom<Uint32Array>(
  (value) => value instanceof Uint32Array,
  "须为 Uint32Array",
);
/** 视口内的格坐标。 */
const cellIndex: z.ZodNumber = z.number().int().min(0).max(0xffff);
/** 视口内的 CSS 像素。 */
const cssPixel: z.ZodNumber = z.number().min(-0x10000).max(0x10000);

/** 字素编码的格子：每格 3 个字，文字按码点拼在 text 里（格式见 @sigo/terminal-view 的 ExternalRendererOverlay）。 */
const packedCells: z.ZodObject<
  { cells: z.ZodCustom<Uint32Array>; text: z.ZodString },
  z.core.$strict
> = z.strictObject({ cells: uint32Array, text: z.string() });

const overlaySchema: z.ZodObject<
  {
    history: z.ZodNullable<
      z.ZodObject<
        { rows: z.ZodNumber; cells: z.ZodCustom<Uint32Array>; text: z.ZodString },
        z.core.$strict
      >
    >;
    selection: z.ZodNullable<
      z.ZodObject<
        { startRow: z.ZodNumber; startCol: z.ZodNumber; endRow: z.ZodNumber; endCol: z.ZodNumber },
        z.core.$strict
      >
    >;
    link: z.ZodNullable<
      z.ZodObject<{ row: z.ZodNumber; startCol: z.ZodNumber; endCol: z.ZodNumber }, z.core.$strict>
    >;
    scrollbar: z.ZodNullable<
      z.ZodObject<
        {
          left: z.ZodNumber;
          trackTop: z.ZodNumber;
          trackHeight: z.ZodNumber;
          thumbTop: z.ZodNumber;
          thumbHeight: z.ZodNumber;
          opacity: z.ZodNumber;
          scrolled: z.ZodBoolean;
        },
        z.core.$strict
      >
    >;
    preedit: z.ZodNullable<typeof packedCells>;
  },
  z.core.$strict
> = z.strictObject({
  history: z.strictObject({ rows: cellIndex, cells: uint32Array, text: z.string() }).nullable(),
  selection: z
    .strictObject({
      startRow: cellIndex,
      startCol: cellIndex,
      endRow: cellIndex,
      endCol: cellIndex,
    })
    .nullable(),
  link: z.strictObject({ row: cellIndex, startCol: cellIndex, endCol: cellIndex }).nullable(),
  scrollbar: z
    .strictObject({
      left: cssPixel,
      trackTop: cssPixel,
      trackHeight: cssPixel,
      thumbTop: cssPixel,
      thumbHeight: cssPixel,
      opacity: z.number().min(0).max(1),
      scrolled: z.boolean(),
    })
    .nullable(),
  preedit: packedCells.nullable(),
});
/** 交互图层（SIGO-185）：选区、悬停链接、滚动条、预编辑与回看历史，主线程终端视图整份推来。 */
export type RendererOverlay = z.infer<typeof overlaySchema>;

export const rendererRequestSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<
      { kind: z.ZodLiteral<"init">; canvas: z.ZodCustom<OffscreenCanvas>; report: z.ZodBoolean },
      z.core.$strict
    >,
    z.ZodObject<
      { kind: z.ZodLiteral<"canvas">; canvas: z.ZodCustom<OffscreenCanvas> },
      z.core.$strict
    >,
    z.ZodObject<{ kind: z.ZodLiteral<"look">; look: typeof lookSchema }, z.core.$strict>,
    z.ZodObject<{ kind: z.ZodLiteral<"frame">; frame: z.ZodCustom<ArrayBuffer> }, z.core.$strict>,
    z.ZodObject<
      { kind: z.ZodLiteral<"localFonts">; fonts: z.ZodArray<typeof localFontSchema> },
      z.core.$strict
    >,
    z.ZodObject<{ kind: z.ZodLiteral<"dispose"> }, z.core.$strict>,
    z.ZodObject<{ kind: z.ZodLiteral<"overlay">; overlay: typeof overlaySchema }, z.core.$strict>,
  ]
> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("init"), canvas: offscreenCanvas, report: z.boolean() }),
  // 画布像素尺寸变了：主线程换一块按新尺寸建好的画布（WebKit 里 Worker 改尺寸后 WebGPU 不再上屏）。
  z.strictObject({ kind: z.literal("canvas"), canvas: offscreenCanvas }),
  z.strictObject({ kind: z.literal("look"), look: lookSchema }),
  z.strictObject({ kind: z.literal("frame"), frame: arrayBuffer }),
  // 整组替换：Worker 先清掉之前登记的本机字体再逐个登记。
  z.strictObject({ kind: z.literal("localFonts"), fonts: z.array(localFontSchema).max(32) }),
  z.strictObject({ kind: z.literal("dispose") }),
  // 交互图层（SIGO-185，只追加）：与差分帧按发送顺序应用。
  z.strictObject({ kind: z.literal("overlay"), overlay: overlaySchema }),
]);
export type RendererRequest = z.infer<typeof rendererRequestSchema>;

const duration: z.ZodNumber = z.number().min(0);

export const rendererEventSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{ kind: z.ZodLiteral<"ready"> }, z.core.$strict>,
    z.ZodObject<{ kind: z.ZodLiteral<"unavailable">; reason: z.ZodString }, z.core.$strict>,
    z.ZodObject<{ kind: z.ZodLiteral<"error">; message: z.ZodString }, z.core.$strict>,
    z.ZodObject<
      {
        kind: z.ZodLiteral<"rendered">;
        seq: z.ZodNumber;
        frames: z.ZodNumber;
        applyMs: z.ZodNumber;
        renderMs: z.ZodNumber;
        gpuMs: z.ZodNumber;
      },
      z.core.$strict
    >,
  ]
> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ready") }),
  z.strictObject({ kind: z.literal("unavailable"), reason: z.string() }),
  z.strictObject({ kind: z.literal("error"), message: z.string() }),
  z.strictObject({
    kind: z.literal("rendered"),
    /** 画这一帧时 Worker 已收到的消息数：主线程据此判断自己发出的外观、帧是否都已画上（见 client 的 whenRendered）。 */
    seq: z.number().int().min(0),
    /** 这一帧消化了几份差分帧。 */
    frames: z.number().int().min(0),
    /** 解码并应用这些差分帧的耗时（毫秒，Worker 内）。 */
    applyMs: duration,
    /** 建场景、上传、编码并提交的耗时。 */
    renderMs: duration,
    /** 从应用第一份差分帧到 GPU 做完这一帧的总耗时。 */
    gpuMs: duration,
  }),
]);
export type RendererEvent = z.infer<typeof rendererEventSchema>;
