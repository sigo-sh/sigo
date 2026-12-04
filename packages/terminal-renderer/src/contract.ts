import { z } from "zod";

// Messages between renderer host <-> renderer module (validated as external input on both sides). React-free; DOM types are checked only at runtime.
// The renderer module is a page singleton (main-thread submission, ADR-0028) shared across hosts; one WebGPU device per page; all main-area panes draw onto a single
// canvas (SIGO-286), with page-unique pane and surface IDs, and every pane message carries `pane`.
// Host: init selects the backend for this host (carries host ID, sent first); surface (with the host's chosen backend) / surfaceCanvas / surfaceResize / layout / surfaceClose manage the single canvas;
// openOnSurface opens a pane on the surface, look pushes appearance, screen attaches the parser worker's screen SAB (ADR-0028), overlay pushes the interaction overlay
// (SIGO-185), close closes a pane; localFonts (module-level) supplies local font files for a font family read via queryLocalFonts
// (SIGO-184) and shared across panes of that family; read reads screen text drawn on a pane.
// Renderer module: backend (chosen backend for a host) / ready / unavailable (neither WebGPU nor WebGL2 available, or wasm not built; the caller's
// terminal view reports renderer unavailable; without pane, applies to that host or all panes) / error (terminal error such as invalid row or device loss; without pane, applies to all panes)
// / presented (single canvas finished drawing a frame) / rendered (timing report per drawn frame when report is enabled, for performance gates) / text (reply to read).

const rgb: z.ZodNumber = z.number().int().min(0).max(0xffffff);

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
  },
  z.core.$strict
> = z.strictObject({
  /** Cell metrics (CSS pixels, measured by the terminal view from the same source as cellSize). */
  cellWidth: z.number().positive().max(512),
  cellHeight: z.number().positive().max(512),
  baseline: z.number().min(0).max(512),
  dpr: z.number().positive().max(8),
  fontFamily: z.string().min(1),
  fontSize: z.number().positive().max(256),
  /** 0xRRGGBB: default foreground, pane background, cursor color, and 16-color palette. */
  foreground: rgb,
  background: rgb,
  cursor: rgb,
  palette: z.array(rgb).length(16),
  cursorStyle: z.enum(RENDERER_CURSOR_STYLES),
  focused: z.boolean(),
  /** Cursor blink: the renderer module toggles visibility every 530ms and redraws only the cursor (SIGO-185). */
  cursorBlink: z.boolean(),
  selectionBackground: rgb,
  selectionForeground: rgb,
});
/** Appearance required by the renderer module to draw a pane. */
export type RendererLook = z.infer<typeof lookSchema>;

/** Per-file size cap for local font files: larger collections (such as full CJK font suites) stay out of the Rust font stack and fall back to browser font rendering. */
export const LOCAL_FONT_MAX_BYTES: number = 32 * 1024 * 1024;

const arrayBuffer = z.custom<ArrayBuffer>(
  (value) => value instanceof ArrayBuffer,
  "须为 ArrayBuffer",
);

/** One local font file: family name, style (1 bold, 2 italic), and raw bytes. */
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
/** Cell coordinate within the viewport. */
const cellIndex: z.ZodNumber = z.number().int().min(0).max(0xffff);
/** CSS pixels within the viewport. */
const cssPixel: z.ZodNumber = z.number().min(-0x10000).max(0x10000);

/** Grapheme-encoded cells: 3 words per cell, with code points concatenated in text (format defined by ExternalRendererOverlay in @sigo/terminal-view). */
const packedCells: z.ZodObject<
  { cells: z.ZodCustom<Uint32Array>; text: z.ZodString },
  z.core.$strict
> = z.strictObject({ cells: uint32Array, text: z.string() });

/** Predictive echo (SIGO-191): predicted cells (same encoding as packedCells) and predicted cursor. */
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

/** Search matches (SIGO-192): 4 words each `[startRow, startCol, endRow, endCol]` (viewport coordinates); `active` is the active match index (-1 = none). */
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
  // SIGO-192: sub-row scroll offset (CSS pixels, less than one row) and search matches.
  scroll: z.number().min(0).max(0x10000).optional(),
  matches: matchesSchema.nullable().optional(),
});
/** Interaction overlay (SIGO-185): selection, hovered link, scrollbar, preedit, and scrollback history pushed as a whole from the main-thread terminal view. */
export type RendererOverlay = z.infer<typeof overlaySchema>;

/** Rendering backend: WebGPU (one device draws all panes), or WebGL2 fallback when WebGPU is unavailable (one GL context per single canvas). */
export const RENDERER_BACKENDS: readonly ["webgpu", "webgl2"] = ["webgpu", "webgl2"] as const;
export type RendererBackend = (typeof RENDERER_BACKENDS)[number];

/** Backend preference: auto tries WebGPU first and falls back to WebGL2 if no adapter is available; webgl2 forces fallback (for tests and troubleshooting). */
export const RENDERER_BACKEND_PREFERENCES: readonly ["auto", "webgl2"] = [
  "auto",
  "webgl2",
] as const;
export type RendererBackendPreference = (typeof RENDERER_BACKEND_PREFERENCES)[number];

const paneId: z.ZodNumber = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/** Renderer host ID: the renderer module is a page singleton while each host selects its own backend (carried on init / backend). */
const hostId: z.ZodNumber = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const canvasPixels: z.ZodNumber = z.number().int().min(1).max(16_384);

/** Backing `<canvas>` for the single canvas (SIGO-286): a page `<canvas>` submitted by the renderer module on the main thread (presents in the same frame as DOM, ADR-0028). */
const surfaceCanvas = z.custom<HTMLCanvasElement>(
  (value) => typeof HTMLCanvasElement !== "undefined" && value instanceof HTMLCanvasElement,
  "须为 <canvas>",
);
const surfaceId: z.ZodNumber = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
/** Device-pixel coordinates and dimensions within a surface. */
const devicePixel: z.ZodNumber = z.number().int().min(-0x10000).max(0x10000);
const deviceOffset: z.ZodNumber = z.number().min(-0x10000).max(0x10000);

/** Where a pane is drawn on the single canvas for this frame: clip rect (device pixels) and grid origin within the clip rect. */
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
    Strict<{
      kind: Kind<"init">;
      host: z.ZodNumber;
      backend: z.ZodEnum<{ auto: "auto"; webgl2: "webgl2" }>;
    }>,
    Strict<{ kind: Kind<"look">; pane: z.ZodNumber; look: typeof lookSchema }>,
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
      canvas: z.ZodCustom<HTMLCanvasElement>;
      backend: z.ZodEnum<{ webgpu: "webgpu"; webgl2: "webgl2" }>;
    }>,
    Strict<{
      kind: Kind<"surfaceCanvas">;
      surface: z.ZodNumber;
      canvas: z.ZodCustom<HTMLCanvasElement>;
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
  z.strictObject({
    kind: z.literal("init"),
    host: hostId,
    backend: z.enum(RENDERER_BACKEND_PREFERENCES),
  }),
  z.strictObject({ kind: z.literal("look"), pane: paneId, look: lookSchema }),
  // Interaction overlay (SIGO-185): applied before the next draw, in send order.
  z.strictObject({ kind: z.literal("overlay"), pane: paneId, overlay: overlaySchema }),
  // Screen SAB input (SIGO-285, ADR-0028): the pane switches to reading the parser worker's shared screen directly; null detaches.
  z.strictObject({ kind: z.literal("screen"), pane: paneId, buffer: sharedBuffer.nullable() }),
  z.strictObject({ kind: z.literal("close"), pane: paneId }),
  // Single canvas (SIGO-286): surface creates a surface and hands over its canvas; surfaceCanvas replaces the canvas (WebGPU, after pixel size changes); surfaceResize updates canvas
  // pixel dimensions (WebGL2); layout specifies all panes and positions to draw this frame (omitted panes still receive updates without drawing) and draws on receipt;
  // surfaceClose closes the surface; openOnSurface opens a pane on the surface (without its own canvas).
  z.strictObject({
    kind: z.literal("surface"),
    surface: surfaceId,
    canvas: surfaceCanvas,
    backend: z.enum(RENDERER_BACKENDS),
  }),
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
  // Read screen text drawn on this pane (acceptance tests and dev instrumentation): waits for the current frame if a draw is pending.
  z.strictObject({ kind: z.literal("read"), pane: paneId, id: z.number().int().min(0) }),
  // Replace all local fonts for a font family at once: panes whose look.fontFamily matches clear previously registered local fonts before registering the new ones.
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
    Strict<{
      kind: Kind<"backend">;
      host: z.ZodNumber;
      backend: z.ZodEnum<{ webgpu: "webgpu"; webgl2: "webgl2" }>;
    }>,
    Strict<{ kind: Kind<"ready">; pane: z.ZodNumber }>,
    Strict<{
      kind: Kind<"presented">;
      surface: z.ZodNumber;
      seq: z.ZodNumber;
      drawMs: z.ZodNumber;
    }>,
    Strict<{
      kind: Kind<"unavailable">;
      pane: z.ZodOptional<z.ZodNumber>;
      host: z.ZodOptional<z.ZodNumber>;
      reason: z.ZodString;
    }>,
    Strict<{ kind: Kind<"error">; pane: z.ZodOptional<z.ZodNumber>; message: z.ZodString }>,
    Strict<{ kind: Kind<"text">; pane: z.ZodNumber; id: z.ZodNumber; text: z.ZodString }>,
    Strict<{
      kind: Kind<"rendered">;
      pane: z.ZodNumber;
      seq: z.ZodNumber;
      screen: z.ZodNumber;
      frames: z.ZodNumber;
      applyMs: z.ZodNumber;
      renderMs: z.ZodNumber;
      gpuMs: z.ZodNumber;
    }>,
  ]
> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("backend"), host: hostId, backend: z.enum(RENDERER_BACKENDS) }),
  z.strictObject({ kind: z.literal("ready"), pane: paneId }),
  // Single canvas finished presenting a frame (SIGO-286): seq is the latest layout applied in this frame; drawMs is time spent building the scene, encoding, and submitting.
  z.strictObject({
    kind: z.literal("presented"),
    surface: surfaceId,
    seq: z.number().int().min(0),
    drawMs: duration,
  }),
  // Without pane: if host is set, applies to all panes of that host (backend selection failed); otherwise applies to all panes.
  z.strictObject({
    kind: z.literal("unavailable"),
    pane: paneId.optional(),
    host: hostId.optional(),
    reason: z.string(),
  }),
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
    /** Count of pane updates received by the renderer module when drawing this frame, including openOnSurface, skipping text readbacks. Used on the main thread to confirm appearance is drawn. */
    seq: z.number().int().min(0),
    /** Screen SAB sequence number drawn in this frame (-1 = no screen attached or nothing read yet). Used on the main thread to confirm SAB contents are drawn. */
    screen: z.number().int().min(-1),
    /** Number of pulls from the screen SAB during this frame (pulled only when the sequence number changed). */
    frames: z.number().int().min(0),
    /** Time spent pulling those SAB rows and passing them to wasm (ms, inside the renderer module). */
    applyMs: duration,
    /** Time spent building the scene, uploading, encoding, and submitting. */
    renderMs: duration,
    /** Total time from the start of the draw batch until the GPU completes this frame (panes in the same batch share one GPU completion). */
    gpuMs: duration,
  }),
]);
export type RendererEvent = z.infer<typeof rendererEventSchema>;
