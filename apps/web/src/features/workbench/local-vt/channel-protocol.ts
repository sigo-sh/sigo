// 主线程 ↔ 数据通道 worker 的消息（ADR-0028，SIGO-285）。结构化克隆，两头都按外部输入校验。
// 终端字节只在 worker 里流动（WebSocket → 解析 worker）；主线程只发控制与已编码的输入，只收屏幕 SAB 与控制状态。
import {
  CHANNEL_END_REASONS,
  CONTROL_OWNERS,
  controlHolderSchema,
  MAX_TERMINAL_IMAGE_BYTES,
  PASTE_RESULTS,
  TAKE_RESULTS,
  terminalImageTypeSchema,
  UNMOUNT_REASONS,
} from "@sigo/terminals/contract";
import { z } from "zod";

const mountId = z.number().int().min(1).max(0xffff_ffff);
const size = z.number().int().min(1).max(0xffff);
const bytes = z.instanceof(Uint8Array);
const request = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const count = z.number().int().min(0).max(0xffff_ffff);
/** 结果对应的屏幕 SAB 帧（SIGO-287）：帧号、同一帧的历史行数、同步输出是否压着发布。 */
const stamp = { frame: count, scrollback: count, held: z.boolean() };
const point = z.strictObject({ x: count, y: count });
const words = z.custom<Uint32Array>((value) => value instanceof Uint32Array);
/**
 * 一条传输服务哪台电脑（SIGO-293）：挂载按 `environmentId` 分到各自的传输——本机电脑是回环 WebSocket 或端口，
 * 经中继的每台电脑一条隧道。
 */
const route = z.string().min(1).max(1024);

/** 搜索最多回这么多个匹配（从新到旧）。 */
export const LOCAL_SEARCH_LIMIT = 10_000;

/**
 * 一条数据通道的传输（SIGO-289）：浏览器与未托管 Companion 的桌面是回环 WebSocket 地址，桌面托管 Companion 时是
 * 主进程交来的 MessagePort；Companion 连不上时 `unavailable`。
 */
export const recordLinkOfferSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("port"), port: z.instanceof(MessagePort) }),
  z.strictObject({ kind: z.literal("websocket"), url: z.url({ protocol: /^wss?$/ }) }),
  /**
   * 经中继的远程电脑（SIGO-293）：worker 自己开端到端加密隧道。`proof` 是主线程用设备密钥签好的 observe 持钥证明
   * （JSON，一次性，每次开通道重新要），`session` 是这台电脑的 AccessSession。
   */
  z.strictObject({
    kind: z.literal("relay"),
    service: z.url({ protocol: /^https?$/ }),
    environmentId: z.string().min(1).max(1024),
    pin: z.string().min(1).max(1024),
    credential: z.string().min(1).max(8192),
    session: z.string().max(8192).nullable(),
    proof: z.string().min(1).max(4096),
  }),
  z.strictObject({ kind: z.literal("unavailable") }),
]);
export type RecordLinkOffer = z.infer<typeof recordLinkOfferSchema>;

export const toChannelSchema = z.discriminatedUnion("t", [
  /** 主线程编译好的 wasm 版 libghostty-vt（与主线程按键编码共用一份）。 */
  z.strictObject({ t: z.literal("init"), module: z.instanceof(WebAssembly.Module) }),
  /** 回应 worker 的 `link` 请求（`route` 是这条传输服务的电脑，见 `mount.environmentId`）。 */
  z.strictObject({ t: z.literal("link"), route, link: recordLinkOfferSchema }),
  z.strictObject({
    t: z.literal("mount"),
    mountId,
    visible: z.boolean(),
    environmentId: z.string().min(1).max(1024),
    coreId: z.string().min(1).max(1024),
    address: z.string().min(1).max(1024),
  }),
  z.strictObject({ t: z.literal("unmount"), mountId }),
  z.strictObject({ t: z.literal("visibility"), mountId, visible: z.boolean() }),
  /** 窗格获得键盘焦点：仅用于本机数据通道/解析 worker 优先级提示，不发新协议码给 Companion（SIGO-323）。 */
  z.strictObject({ t: z.literal("focus"), mountId }),
  /** 接管加 RESIZE（不等回执）；之后的输入在 worker 里排队到代次确认。 */
  z.strictObject({ t: z.literal("take"), mountId, takeId: mountId, cols: size, rows: size }),
  z.strictObject({ t: z.literal("resize"), mountId, cols: size, rows: size }),
  /** 点击兜底（SIGO-299）：程序按这个尺寸重画完（PTY 到了这个尺寸后输出停顿）时回 `redrawn`。 */
  z.strictObject({ t: z.literal("redraw"), mountId, cols: size, rows: size }),
  /** 主线程已编码好的输入字节（按键、粘贴、输入法确认的文字）。 */
  z.strictObject({ t: z.literal("input"), mountId, data: bytes }),
  /**
   * 一整张图片（ADR-0027，SIGO-288）：worker 切成 image 记录，与输入同一条队列排序、带发出时的代次；
   * `bracketed` 是主线程此刻读到的 DEC 2004。
   */
  z.strictObject({
    t: z.literal("image"),
    mountId,
    pasteId: mountId,
    type: terminalImageTypeSchema,
    bracketed: z.boolean(),
    data: bytes.refine(
      (data) => data.byteLength > 0 && data.byteLength <= MAX_TERMINAL_IMAGE_BYTES,
      "image size",
    ),
  }),
  /** 输入被拒后主线程接管不了（窗格已不可见）：等重发的输入丢弃，回 `unsent`（SIGO-300）。 */
  z.strictObject({ t: z.literal("dropUnsent"), mountId }),
  /** 取消尚未提交的图片粘贴（切换窗格、失焦、终端变了）。 */
  z.strictObject({ t: z.literal("pasteCancel"), mountId, pasteId: mountId }),
  /** 读本地历史第 `start` 行起（0 最旧）的 `count` 行（SIGO-287）。 */
  z.strictObject({
    t: z.literal("history"),
    mountId,
    req: request,
    start: count,
    count: z.number().int().min(1).max(1000),
  }),
  /** 在本地屏幕与历史里搜索（SIGO-287）。 */
  z.strictObject({
    t: z.literal("search"),
    mountId,
    req: request,
    needle: z.string().min(1).max(4096),
    caseSensitive: z.boolean(),
    limit: z.number().int().min(1).max(LOCAL_SEARCH_LIMIT),
  }),
]);
export type ToChannel = z.infer<typeof toChannelSchema>;

export const fromChannelSchema = z.discriminatedUnion("t", [
  /** worker 要开（或重开）某台电脑的数据通道：主线程按电脑与所在壳回一条传输。 */
  z.strictObject({ t: z.literal("link"), route }),
  /** 这个挂载的屏幕换了一块 SAB（挂上、超出容量、解析 worker 重建之后）。 */
  z.strictObject({
    t: z.literal("screen"),
    mountId,
    buffer: z.custom<SharedArrayBuffer>((value) => value instanceof SharedArrayBuffer),
  }),
  /** core 回报的 PTY 尺寸（标题栏行列）。 */
  z.strictObject({ t: z.literal("size"), mountId, cols: size, rows: size }),
  /**
   * 本地画面（引擎与视图）的网格（SIGO-291）：接管或改尺寸发出时本地先定，PTY 追上前不跟中途回报；
   * 别人持有或接管被拒时跟 PTY。
   */
  z.strictObject({ t: z.literal("grid"), mountId, cols: size, rows: size }),
  z.strictObject({
    t: z.literal("control"),
    mountId,
    epoch: z.number().int().min(0),
    takeId: z.number().int().min(0),
    take: z.enum(TAKE_RESULTS),
    owner: z.enum(CONTROL_OWNERS),
    holder: controlHolderSchema.optional(),
    viewers: z.array(controlHolderSchema),
  }),
  /**
   * 输入因代次过期或未持有被 Companion 拒了（SIGO-300）：worker 留着它们，请主线程按 ADR-0016 重新接管，
   * 回执到后按原顺序重发；接管不了时回 `dropUnsent`。
   */
  z.strictObject({ t: z.literal("retake"), mountId }),
  /** 输入没能发出（接管被拒、重发后仍被拒、写不进终端）。 */
  z.strictObject({ t: z.literal("unsent"), mountId, bytes: z.number().int().min(0) }),
  /** 输入已发出但回执丢失（挂载结束时还在途、Companion 报回执丢失）：结果未知，不重放（SIGO-260）。 */
  z.strictObject({ t: z.literal("unknown"), mountId, bytes: z.number().int().min(0) }),
  z.strictObject({ t: z.literal("unmounted"), mountId, reason: z.enum(UNMOUNT_REASONS) }),
  z.strictObject({ t: z.literal("clipboard"), mountId, text: z.string() }),
  /** 图片粘贴的结果（Companion 的 paste 记录；排队时就被拒的由 worker 直接回 rejected）。 */
  z.strictObject({
    t: z.literal("paste"),
    mountId,
    pasteId: mountId,
    /** `unknown`：分片已发出、挂载结束前没等到结果（SIGO-260），只在 worker 与主线程之间。 */
    result: z.enum([...PASTE_RESULTS, "unknown"]),
  }),
  /** 本地历史读取的结果（打包格式同屏幕 SAB）。 */
  z.strictObject({
    t: z.literal("history"),
    req: request,
    ...stamp,
    start: count,
    rows: count,
    cols: count,
    cells: words,
    extras: words,
  }),
  /** 本地搜索的结果：整屏坐标（y 从最旧历史行算），从新到旧。 */
  z.strictObject({
    t: z.literal("search"),
    req: request,
    ...stamp,
    total: count,
    matches: z.array(z.strictObject({ start: point, end: point })).max(LOCAL_SEARCH_LIMIT),
  }),
  /** 历史或搜索请求失败（挂载已卸、解析 worker 重建等）。 */
  z.strictObject({ t: z.literal("failed"), req: request }),
  /**
   * 第一屏完整画面已进 SAB（SIGO-293）：挂上后 core 的重放画面收齐（输出停了一小会儿，或刷屏时到了上限）并已发布；
   * PTY 尺寸变了（接管后程序重画）时重画收齐再报一次。未挂载的远程终端切换时等它到了才当帧切过去。
   */
  z.strictObject({ t: z.literal("ready"), mountId }),
  /** 程序已按 `redraw` 要的尺寸重画完，且已发布进 SAB（SIGO-299）。 */
  z.strictObject({ t: z.literal("redrawn"), mountId }),
  /** 程序收到 SIGWINCH 会不会重画（按 PTY 尺寸变化后有没有出字学到的，结论变了才发，SIGO-296）。 */
  z.strictObject({ t: z.literal("winch"), mountId, redraws: z.boolean() }),
  /** 某台电脑的整条通道结束（撤权、Companion 停止、断线）：这条传输上的挂载随之结束。 */
  z.strictObject({
    t: z.literal("end"),
    route,
    reason: z.union([z.enum(CHANNEL_END_REASONS), z.literal("closed")]),
  }),
]);
export type FromChannel = z.infer<typeof fromChannelSchema>;
