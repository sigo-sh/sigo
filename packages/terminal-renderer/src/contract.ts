import { z } from "zod";

// 主线程 ↔ 渲染 Worker 的消息（结构化克隆，两头都按外部输入校验）。React-free、DOM 类型只在运行时判断。
// 一个页面一个 Worker、一个 GPU 设备画全部窗格（SIGO-187），窗格消息都带窗格号 `pane`。
// 主线程：init 选后端（Worker 级，第一条）；open 开窗格并交出画布（OffscreenCanvas 转移），canvas 换画布（WebGPU），
// resize 改画布像素尺寸（WebGL2 回退），release 隐藏时释放画布像素，look 推外观，frame 转交 Host 的差分帧
// （ArrayBuffer 转移），overlay 推交互图层（SIGO-185），close 关窗格；localFonts（Worker 级）交来经 queryLocalFonts
// 读出的某个字体族的本机字体文件（ArrayBuffer 转移，SIGO-184），同族窗格共用；read 读窗格画上的屏幕文字。
// Worker：backend（Worker 级，选定的后端）/ ready / unavailable（没有 WebGPU 也没有 WebGL2，或 wasm 未构建，调用方
// 终端视图报「渲染器不可用」；不带 pane 时归全部窗格）/ error（坏帧、设备错误等终态错误；不带 pane 时归全部窗格）
// / rendered（开了 report 时每画一帧报一次耗时，性能门禁用）/ text（read 的回复）。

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
  /** 格子度量（CSS 像素，终端视图量的，与视图 cellSize 同源）。 */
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
const sharedBuffer = z.custom<SharedArrayBuffer>(
  (value) => typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer,
  "须为 SharedArrayBuffer",
);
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

/** 预测回显（SIGO-191）：预测字按格编码（同 packedCells）与预测光标。 */
const predictionSchema: z.ZodObject<
  {
    cells: z.ZodCustom<Uint32Array>;
    text: z.ZodString;
    cursor: z.ZodNullable<z.ZodObject<{ col: z.ZodNumber; row: z.ZodNumber }, z.core.$strict>>;
  },
  z.core.$strict
> = z.strictObject({
  cells: uint32Array,
  text: z.string(),
  cursor: z.strictObject({ col: cellIndex, row: cellIndex }).nullable(),
});

/** 搜索匹配（SIGO-192）：每个 4 个字 `[起行, 起列, 止行, 止列]`（视口坐标），`active` 是当前项下标（-1 = 没有）。 */
const matchesSchema: z.ZodObject<
  { spans: z.ZodCustom<Uint32Array>; active: z.ZodNumber },
  z.core.$strict
> = z.strictObject({ spans: uint32Array, active: z.number().int().min(-1) });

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
        {
          startRow: z.ZodNumber;
          startCol: z.ZodNumber;
          endRow: z.ZodNumber;
          endCol: z.ZodNumber;
          rectangle: z.ZodOptional<z.ZodBoolean>;
        },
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
    prediction: z.ZodOptional<z.ZodNullable<typeof predictionSchema>>;
    scroll: z.ZodOptional<z.ZodNumber>;
    matches: z.ZodOptional<z.ZodNullable<typeof matchesSchema>>;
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
      rectangle: z.boolean().optional(),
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
  prediction: predictionSchema.nullable().optional(),
  // SIGO-192：亚行滚动（CSS 像素，不足一行）与搜索匹配。
  scroll: z.number().min(0).max(0x10000).optional(),
  matches: matchesSchema.nullable().optional(),
});
/** 交互图层（SIGO-185）：选区、悬停链接、滚动条、预编辑与回看历史，主线程终端视图整份推来。 */
export type RendererOverlay = z.infer<typeof overlaySchema>;

/** 渲染后端：WebGPU（一个设备画全部窗格），或没有 WebGPU 时回退的 WebGL2（每窗格一个 GL 上下文）。 */
export const RENDERER_BACKENDS: readonly ["webgpu", "webgl2"] = ["webgpu", "webgl2"] as const;
export type RendererBackend = (typeof RENDERER_BACKENDS)[number];

/** 选后端：auto 先试 WebGPU、拿不到适配器回退 WebGL2；webgl2 强制回退（测试与排障）。 */
export const RENDERER_BACKEND_PREFERENCES: readonly ["auto", "webgl2"] = [
  "auto",
  "webgl2",
] as const;
export type RendererBackendPreference = (typeof RENDERER_BACKEND_PREFERENCES)[number];

const paneId: z.ZodNumber = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const canvasPixels: z.ZodNumber = z.number().int().min(1).max(16_384);

/**
 * 单画布的画布（SIGO-286）：渲染 Worker 里是转出来的 OffscreenCanvas；渲染模块在主线程提交时是页面里的 `<canvas>`
 * （主线程提交与 DOM 同一帧上屏）。
 */
const surfaceCanvas = z.custom<OffscreenCanvas | HTMLCanvasElement>(
  (value) =>
    (typeof OffscreenCanvas !== "undefined" && value instanceof OffscreenCanvas) ||
    (typeof HTMLCanvasElement !== "undefined" && value instanceof HTMLCanvasElement),
  "须为 OffscreenCanvas 或 <canvas>",
);
const surfaceId: z.ZodNumber = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/** 画面内的设备像素坐标与尺寸。 */
const devicePixel: z.ZodNumber = z.number().int().min(-0x10000).max(0x10000);
const deviceOffset: z.ZodNumber = z.number().min(-0x10000).max(0x10000);

/** 单画布上一个窗格这一帧画在哪：裁剪区（设备像素）与格子原点在裁剪区里的位置。 */
const surfacePlacement: z.ZodObject<
  {
    pane: z.ZodNumber;
    x: z.ZodNumber;
    y: z.ZodNumber;
    width: z.ZodNumber;
    height: z.ZodNumber;
    originX: z.ZodNumber;
    originY: z.ZodNumber;
  },
  z.core.$strict
> = z.strictObject({
  pane: paneId,
  x: devicePixel,
  y: devicePixel,
  width: z.number().int().min(0).max(16_384),
  height: z.number().int().min(0).max(16_384),
  originX: deviceOffset,
  originY: deviceOffset,
});
export type SurfacePlacement = z.infer<typeof surfacePlacement>;

type Strict<T extends z.core.$ZodLooseShape> = z.ZodObject<T, z.core.$strict>;
type Kind<K extends string> = z.ZodLiteral<K>;

export const rendererRequestSchema: z.ZodDiscriminatedUnion<
  [
    Strict<{ kind: Kind<"init">; backend: z.ZodEnum<{ auto: "auto"; webgl2: "webgl2" }> }>,
    Strict<{
      kind: Kind<"open">;
      pane: z.ZodNumber;
      canvas: z.ZodCustom<OffscreenCanvas>;
      report: z.ZodBoolean;
    }>,
    Strict<{ kind: Kind<"canvas">; pane: z.ZodNumber; canvas: z.ZodCustom<OffscreenCanvas> }>,
    Strict<{ kind: Kind<"resize">; pane: z.ZodNumber; width: z.ZodNumber; height: z.ZodNumber }>,
    Strict<{ kind: Kind<"release">; pane: z.ZodNumber }>,
    Strict<{ kind: Kind<"capture">; pane: z.ZodNumber; generation: z.ZodNumber }>,
    Strict<{ kind: Kind<"look">; pane: z.ZodNumber; look: typeof lookSchema }>,
    Strict<{ kind: Kind<"frame">; pane: z.ZodNumber; frame: z.ZodCustom<ArrayBuffer> }>,
    Strict<{ kind: Kind<"overlay">; pane: z.ZodNumber; overlay: typeof overlaySchema }>,
    Strict<{
      kind: Kind<"screen">;
      pane: z.ZodNumber;
      buffer: z.ZodNullable<z.ZodCustom<SharedArrayBuffer>>;
    }>,
    Strict<{ kind: Kind<"close">; pane: z.ZodNumber }>,
    Strict<{
      kind: Kind<"surface">;
      surface: z.ZodNumber;
      canvas: z.ZodCustom<OffscreenCanvas | HTMLCanvasElement>;
    }>,
    Strict<{
      kind: Kind<"surfaceCanvas">;
      surface: z.ZodNumber;
      canvas: z.ZodCustom<OffscreenCanvas | HTMLCanvasElement>;
    }>,
    Strict<{
      kind: Kind<"surfaceResize">;
      surface: z.ZodNumber;
      width: z.ZodNumber;
      height: z.ZodNumber;
    }>,
    Strict<{
      kind: Kind<"layout">;
      surface: z.ZodNumber;
      seq: z.ZodNumber;
      panes: z.ZodArray<typeof surfacePlacement>;
    }>,
    Strict<{ kind: Kind<"surfaceClose">; surface: z.ZodNumber }>,
    Strict<{
      kind: Kind<"openOnSurface">;
      pane: z.ZodNumber;
      surface: z.ZodNumber;
      report: z.ZodBoolean;
    }>,
    Strict<{ kind: Kind<"read">; pane: z.ZodNumber; id: z.ZodNumber }>,
    Strict<{
      kind: Kind<"localFonts">;
      family: z.ZodString;
      fonts: z.ZodArray<typeof localFontSchema>;
    }>,
  ]
> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("init"), backend: z.enum(RENDERER_BACKEND_PREFERENCES) }),
  z.strictObject({
    kind: z.literal("open"),
    pane: paneId,
    canvas: offscreenCanvas,
    report: z.boolean(),
  }),
  // 画布像素尺寸变了（WebGPU）：主线程换一块按新尺寸建好的画布（WebKit 里 Worker 改尺寸后 WebGPU 不再上屏）。
  z.strictObject({ kind: z.literal("canvas"), pane: paneId, canvas: offscreenCanvas }),
  // 画布像素尺寸变了（WebGL2）：GL 上下文跟画布绑定，不能换画布，由 Worker 改尺寸。
  z.strictObject({
    kind: z.literal("resize"),
    pane: paneId,
    width: canvasPixels,
    height: canvasPixels,
  }),
  // 隐藏且不保留画布：释放画布像素，之后的 canvas / resize 再画回来（网格状态留着，整屏重画）。
  z.strictObject({ kind: z.literal("release"), pane: paneId }),
  z.strictObject({ kind: z.literal("capture"), pane: paneId, generation: paneId }),
  z.strictObject({ kind: z.literal("look"), pane: paneId, look: lookSchema }),
  z.strictObject({ kind: z.literal("frame"), pane: paneId, frame: arrayBuffer }),
  // 交互图层（SIGO-185）：与差分帧按发送顺序应用。
  z.strictObject({ kind: z.literal("overlay"), pane: paneId, overlay: overlaySchema }),
  // 屏幕 SAB 输入（SIGO-285，ADR-0028）：窗格改为直接读解析 worker 的共享屏幕；null 卸下。
  z.strictObject({ kind: z.literal("screen"), pane: paneId, buffer: sharedBuffer.nullable() }),
  z.strictObject({ kind: z.literal("close"), pane: paneId }),
  // 单画布（SIGO-286）：surface 建画面并交出画布；surfaceCanvas 换画布（WebGPU，像素尺寸变了）；surfaceResize 改画布
  // 像素尺寸（WebGL2）；layout 一次给出这一帧全部要画的窗格与位置（不在其中的窗格照常收内容、不画），收到即画；
  // surfaceClose 关画面；openOnSurface 在画面上开窗格（不带自己的画布）。
  z.strictObject({ kind: z.literal("surface"), surface: surfaceId, canvas: surfaceCanvas }),
  z.strictObject({ kind: z.literal("surfaceCanvas"), surface: surfaceId, canvas: surfaceCanvas }),
  z.strictObject({
    kind: z.literal("surfaceResize"),
    surface: surfaceId,
    width: canvasPixels,
    height: canvasPixels,
  }),
  z.strictObject({
    kind: z.literal("layout"),
    surface: surfaceId,
    seq: z.number().int().min(0),
    panes: z.array(surfacePlacement).max(512),
  }),
  z.strictObject({ kind: z.literal("surfaceClose"), surface: surfaceId }),
  z.strictObject({
    kind: z.literal("openOnSurface"),
    pane: paneId,
    surface: surfaceId,
    report: z.boolean(),
  }),
  // 读这个窗格画上的屏幕文字（验收与开发埋点）：有待画的内容时等这一帧画完再回。
  z.strictObject({ kind: z.literal("read"), pane: paneId, id: z.number().int().min(0) }),
  // 一个字体族的本机字体整组替换：字体设置（look.fontFamily）与之相同的窗格先清掉之前登记的本机字体再逐个登记。
  z.strictObject({
    kind: z.literal("localFonts"),
    family: z.string().min(1),
    fonts: z.array(localFontSchema).max(32),
  }),
]);
export type RendererRequest = z.infer<typeof rendererRequestSchema>;

const duration: z.ZodNumber = z.number().min(0);

export const rendererEventSchema: z.ZodDiscriminatedUnion<
  [
    Strict<{ kind: Kind<"backend">; backend: z.ZodEnum<{ webgpu: "webgpu"; webgl2: "webgl2" }> }>,
    Strict<{ kind: Kind<"ready">; pane: z.ZodNumber }>,
    Strict<{
      kind: Kind<"presented">;
      surface: z.ZodNumber;
      seq: z.ZodNumber;
      drawMs: z.ZodNumber;
    }>,
    Strict<{
      kind: Kind<"captured">;
      pane: z.ZodNumber;
      generation: z.ZodNumber;
      bitmap: z.ZodCustom<ImageBitmap>;
    }>,
    Strict<{ kind: Kind<"unavailable">; pane: z.ZodOptional<z.ZodNumber>; reason: z.ZodString }>,
    Strict<{ kind: Kind<"error">; pane: z.ZodOptional<z.ZodNumber>; message: z.ZodString }>,
    Strict<{ kind: Kind<"text">; pane: z.ZodNumber; id: z.ZodNumber; text: z.ZodString }>,
    Strict<{
      kind: Kind<"rendered">;
      pane: z.ZodNumber;
      seq: z.ZodNumber;
      frames: z.ZodNumber;
      applyMs: z.ZodNumber;
      renderMs: z.ZodNumber;
      gpuMs: z.ZodNumber;
    }>,
  ]
> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("backend"), backend: z.enum(RENDERER_BACKENDS) }),
  z.strictObject({ kind: z.literal("ready"), pane: paneId }),
  // 单画布画完一帧（SIGO-286）：seq 是这一帧用上的最新 layout；drawMs 是建场景、编码、提交的耗时。
  z.strictObject({
    kind: z.literal("presented"),
    surface: surfaceId,
    seq: z.number().int().min(0),
    drawMs: duration,
  }),
  z.strictObject({
    kind: z.literal("captured"),
    pane: paneId,
    generation: paneId,
    bitmap: z.custom<ImageBitmap>(
      (value) => typeof ImageBitmap !== "undefined" && value instanceof ImageBitmap,
    ),
  }),
  z.strictObject({ kind: z.literal("unavailable"), pane: paneId.optional(), reason: z.string() }),
  z.strictObject({ kind: z.literal("error"), pane: paneId.optional(), message: z.string() }),
  z.strictObject({
    kind: z.literal("text"),
    pane: paneId,
    id: z.number().int().min(0),
    text: z.string(),
  }),
  z.strictObject({
    kind: z.literal("rendered"),
    pane: paneId,
    /** 绘制这帧时 Worker 已收到的窗格更新数，含 open，跳过文字回读。主线程用它确认外观和帧已画上。 */
    seq: z.number().int().min(0),
    /** 这一帧消化了几份差分帧。 */
    frames: z.number().int().min(0),
    /** 解码并应用这些差分帧的耗时（毫秒，Worker 内）。 */
    applyMs: duration,
    /** 建场景、上传、编码并提交的耗时。 */
    renderMs: duration,
    /** 从应用第一份差分帧到 GPU 做完这一帧的总耗时（同一绘制批次的窗格共用同一次 GPU 完成）。 */
    gpuMs: duration,
  }),
]);
export type RendererEvent = z.infer<typeof rendererEventSchema>;
