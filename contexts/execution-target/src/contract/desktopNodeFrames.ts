import { z } from "zod";

// 桌面节点 WS 的帧体（ADR-0262 §3 / §6，规格 `docs/bot/desktop-node.md` §2 / §4 / §5.4.1 / §9）：所有者 DO ↔ 桌面执行器在
// `/v1/ws?node=` 连接上收发的 JSON 文本帧。线上形状住契约门（ADR-0319 §1，SIG-228），`desktopNodeSocket` 按它逐字段描述；domain 的
// `desktopNodeProtocol` 从这里引并做编解码，两端（apps/bot 与执行器、`FakeDesktopNode`）都只经那里。
//
// - 未知 `type` 一律拒收，不猜；已知帧上的多余字段丢弃（zod 默认 strip）——`telemetry` 只留白名单字段，零内容（§9）；
// - 长度上限是协议的一部分（两端一致才互认）。

// ── 封闭枚举（契约不能 import domain：与 domain 同名常量各存一份，`contractConformance.test.ts` 守两边同值）──

const Id = z.string().min(1).max(128);

const ShortText = z.string().max(200);

const IsoTime = z.string().min(1).max(64);

/** 一条后台命令的归属与摘要（不含输出）。 */
const BackgroundCommandSchema = z.object({
  commandId: Id,
  botId: Id,
  summary: z.string().max(400),
  startedAt: IsoTime,
});

/** 执行结果（账本按 `actionId` 结掉；输出在执行器侧截断后上传，恒为污染，ADR-0256）。 */
const ActionResultSchema = z.object({
  actionId: Id,
  status: z.enum(["ok", "error"]),
  output: z.unknown(),
});

/** 本机能力（domain `DESKTOP_CAPABILITIES`）。 */
export const DESKTOP_CAPABILITY_VALUES = ["browser", "files", "shell", "gui"] as const;

/** 后台命令被掐的原因（domain `DESKTOP_BACKGROUND_KILLED_REASONS`）。 */
export const DESKTOP_BACKGROUND_KILLED_REASON_VALUES = [
  "stopped",
  "max_duration",
  "app_quit",
  "disabled",
  "removed",
  "desktop_unavailable",
  "capability_disabled",
] as const;

/**
 * `desktop__copy_to_computer` 的字节分片（SIGLA-2257）：执行器在沙箱里读出文件后按 512 KiB 一片、base64 编码随节点 WS
 * 上行；DO 按 `actionId` 顺序拼回，再交给云电脑的上传落盘入口。单帧 base64 约 683 KB，远低于 WS 单帧上限。
 */
export const DESKTOP_COPY_CHUNK_BYTES = 512 * 1024;

/** 单帧 base64 字符上限（512 KiB → 699,052；留余量）。 */
export const DESKTOP_COPY_CHUNK_MAX_CHARS = 700_000;

/**
 * 扫码钉住的结论（规格 §4.4）：`added` 已写入；`denied` 电脑上拒绝 / 关窗；`invalid` `mac` 或公钥不对；
 * `expired` 二维码已过期或已用过（或确认窗超时）；`unavailable` 加固确认窗不可用 / 开关已关（fail-closed）。
 */
export const DESKTOP_APPROVER_PAIRING_OUTCOMES = [
  "added",
  "denied",
  "invalid",
  "expired",
  "unavailable",
] as const;

/** 本机授权的镜像（ADR-0262 §3）：DO 只用来算可见集 / 候选与三端显示，不参与本机判定。 */
export const DesktopNodeMirrorSchema = z.object({
  /** 「允许 Bot 使用这台电脑」本机开关。 */
  enabled: z.boolean(),
  /** 「信任这台电脑」。 */
  trusted: z.boolean(),
  approvers: z
    .array(z.object({ approverId: Id, deviceName: ShortText }))
    .max(20)
    .default([]),
  /** 各类能力本机是否可用（金丝雀、扩展连接、AX 授权等的结论）。 */
  capabilities: z
    .object(
      Object.fromEntries(
        DESKTOP_CAPABILITY_VALUES.map((capability) => [capability, z.boolean()]),
      ) as {
        [K in (typeof DESKTOP_CAPABILITY_VALUES)[number]]: z.ZodBoolean;
      },
    )
    .partial()
    .default({}),
});

/** 确认窗 / 手机批准卡上给人看的结构化动作（规格 §4.3「内容」：两端同一份）。 */
export const DesktopApprovalContentSchema = z.object({
  botName: ShortText,
  /** 用户原话摘要（「你的请求」一行，SIGLA-2266）：发起这次调用的那条用户消息截断；Routine / 拿不到时不带。 */
  userIntent: ShortText.optional(),
  category: z.enum(["browser", "files", "command"]),
  fields: z
    .array(
      z.object({
        kind: z.enum(["url", "element", "text", "path", "content", "command", "cwd"]),
        value: z.string().max(4_000),
      }),
    )
    .max(8),
  tainted: z.boolean(),
  background: z.boolean(),
});

// —— DO → 节点 ——

export const DesktopNodeDownFrameSchema = z.discriminatedUnion("type", [
  /** 下发一个动作；账本行在发帧前已写成 `dispatched`。`action` 的结构归各工具切片。 */
  z.object({
    type: z.literal("dispatch"),
    actionId: Id,
    toolCallId: Id,
    /** 发起它的 Run：执行器据此在 Run 结束时收尾（关掉为它新开的标签，§5.1）。 */
    runId: Id.optional(),
    /**
     * 发起它的 bot（SIGLA-2256）：后台命令归属启动它的 bot，执行器按它记归属、按它过滤读 / 停 / 列（ADR-0277 §2）。
     * 不进 `actionHash`——归属不是用户确认的内容。
     */
    botId: Id.optional(),
    /**
     * 发起它的 Run 来源（SIGLA-2259，规格 §6）：`routine` = 无人值守，执行器不弹本机确认窗、每个动作直接推手机；也不能起
     * 后台命令。不进 `actionHash`——来源不改「执行什么」。
     */
    source: z.enum(["user", "routine", "desktop_command"]).optional(),
    deadline: IsoTime,
    /**
     * 确认窗与托盘的展示上下文（§4.3 / §10.5）：bot 名、本次对话是否读过外部内容。不进 `actionHash`——只决定怎么
     * 展示，不决定执行什么。
     */
    context: z
      .object({
        botName: ShortText,
        tainted: z.boolean(),
        /** 用户原话摘要（确认窗与手机批准卡的「你的请求」，SIGLA-2266）；Routine / 拿不到时不带。 */
        userIntent: ShortText.optional(),
        /** Routine 来源时的 Routine 名（托盘「Routine “名字” is using this computer」，SIGLA-2266）。 */
        routineName: ShortText.optional(),
      })
      .optional(),
    /**
     * 本次动作的运维策略（§11）：H1 的 KV 追加名单。只加不减随包底线——执行器与扩展各有一份底线，
     * DO 这里给空也不放宽硬拦。
     */
    policy: z
      .object({ financeSites: z.array(z.string().max(253)).max(500).default([]) })
      .optional(),
    action: z.record(z.string(), z.unknown()),
  }),
  /** 尽力取消（超时 / Run 取消）。 */
  z.object({ type: z.literal("cancel"), actionId: Id }),
  /** 三端电脑详情停一条后台命令（收紧，不确认，ADR-0277 §8）：结果经 `command_finished` 回来。 */
  z.object({ type: z.literal("command_stop"), commandId: Id }),
  /**
   * 回收这台电脑上全部后台命令（ADR-0277 §4）：运维急停（`desktop_unavailable`）、`disabledCapabilities` 含 `shell`
   *（`capability_disabled`）。本机关开关 / 移除 / 退出由执行器自己处理，不经这一帧。
   */
  z.object({
    type: z.literal("commands_stop_all"),
    reason: z.enum(["desktop_unavailable", "capability_disabled"]),
  }),
  /** DO 已记下这条后台命令的终态（同一 `commandId` 只唤起一次）：执行器据此删掉本机的待补交。 */
  z.object({ type: z.literal("command_finished_ack"), commandId: Id }),
  /** 一个 Run 结束：执行器关掉为它新开的标签（§5.1「同一 Run 结束时关掉它新开的标签」）。 */
  z.object({ type: z.literal("run_finished"), runId: Id }),
  /** 动作确认在某一端有了结论，其余端的提示随即关闭（§4.2）。 */
  z.object({
    type: z.literal("confirmation_resolved"),
    actionId: Id,
    outcome: z.enum(["allowed", "denied", "timeout", "user_away"]),
  }),
  /** 收紧指令（任一端可发，当场生效，ADR-0262 §3）：关「信任这台电脑」/ 删某部审批手机。 */
  z.object({ type: z.literal("trust_off") }),
  z.object({ type: z.literal("approver_remove"), approverId: Id }),
  /**
   * 扫码钉住的回传（规格 §4.4 第 2 步）：手机经 DO 送来 `{ approverPubKey, deviceName, mac }`。DO 只转发——它不知道 `k`，
   * 伪造不了 `mac`；执行器验过 `mac` 还要 main 的加固确认窗硬件点击才写入（ADR-0275 §5）。
   */
  z.object({
    type: z.literal("approver_pair"),
    pairingId: Id,
    approverPubKey: z.string().min(1).max(128),
    deviceName: ShortText,
    mac: z.string().min(1).max(64),
  }),
  /**
   * 手机的批准（规格 §4.4「每次批准」，SIGLA-2253）：手机签 `{ requestId, nodeId, actionHash, decision, ts }`，DO 只转发。
   * 执行器验五项（公钥在列表 / 签名 / `actionHash` / `ts` ±120 s / `requestId` 未用过），任一不过不执行。
   */
  z.object({
    type: z.literal("approval"),
    actionId: Id,
    requestId: Id,
    approverId: Id,
    actionHash: z.string().min(1).max(128),
    decision: z.enum(["allow_once", "deny"]),
    ts: z.int().nonnegative(),
    signature: z.string().min(1).max(128),
  }),
]);

// —— 节点 → DO ——

export const DesktopTelemetrySignalSchema = z.object({
  category: z.enum(["incident", "block", "health", "count"]),
  code: z.string().min(1).max(64),
  reason: z.string().max(64).optional(),
  capability: z.enum(DESKTOP_CAPABILITY_VALUES).optional(),
  errorCode: z.string().max(64).optional(),
  confirmation: z
    .object({
      outcome: z.enum(["allowed", "denied", "timeout", "user_away", "trusted"]),
      side: z.enum(["desktop", "phone", "trusted"]),
    })
    .optional(),
  toolCallId: Id.optional(),
  count: z.int().min(0).max(1_000_000).optional(),
  windowStart: IsoTime.optional(),
  windowEnd: IsoTime.optional(),
});

export const DesktopNodeUpFrameSchema = z.discriminatedUnion("type", [
  /** 建连第一帧：版本、镜像、断线期间完成的结果补交（DO 只结自己账上已有的行）。 */
  z.object({
    type: z.literal("hello"),
    appVersion: z.string().min(1).max(64),
    mirror: DesktopNodeMirrorSchema,
    inflight: z.array(ActionResultSchema).max(64).default([]),
    /**
     * 在跑的后台命令（SIGLA-2256）：启动结果在断线里丢了时，DO 据此补镜像行（归属是当初下发帧带来的 `botId`），免得命令跑着却
     * 没人看得见、停不了。
     */
    background: z.array(BackgroundCommandSchema).max(16).default([]),
  }),
  /** 本机授权变化后上报的镜像。 */
  z.object({ type: z.literal("mirror"), mirror: DesktopNodeMirrorSchema }),
  /** 执行器收到下发并开始执行。 */
  z.object({ type: z.literal("accepted"), actionId: Id }),
  /** 动作确认状态（落成确认状态卡）。 */
  z.object({
    type: z.literal("confirmation_status"),
    actionId: Id,
    state: z.enum(["pending", "allowed", "denied", "timeout", "user_away", "trusted", "stopped"]),
    by: z.enum(["desktop", "phone"]).optional(),
    /** `by: "phone"` 时是哪部审批手机（DO 换成手机名给状态卡）。 */
    approverId: Id.optional(),
  }),
  /**
   * 要推手机了（规格 §4.2：锁屏直接推 / 未锁 20 s 无人点 / Routine）：执行器把这次确认的 `requestId` 与给人看的结构化动作交给
   * DO，DO 推到所有审批手机、供手机批准卡拉取。`actionHash` 不在这里——DO 账上本来就有，手机签的就是那一份。
   */
  z.object({
    type: z.literal("approval_request"),
    actionId: Id,
    requestId: Id,
    expiresAt: IsoTime,
    content: DesktopApprovalContentSchema,
  }),
  z.object({ type: z.literal("result"), ...ActionResultSchema.shape }),
  /**
   * `desktop__copy_to_computer` 的一片字节（SIGLA-2257）：`index` 从 0 递增，`data` 是原始字节的 base64；同一 `actionId` 的
   * 分片按 WS 顺序到达，最后一条 `result` 收口。未知 `actionId` / 顺序不对 / 超总量一律拒收。
   */
  z.object({
    type: z.literal("copy_chunk"),
    actionId: Id,
    index: z.int().min(0).max(100_000),
    data: z.string().min(1).max(DESKTOP_COPY_CHUNK_MAX_CHARS),
  }),
  /**
   * 后台命令进入终态（ADR-0277 §6）：离线时本机缓存、上线补交，直到 DO 回 `command_finished_ack`；DO 按 `commandId` 幂等，
   * 同一条只唤起一次。
   */
  z.object({
    type: z.literal("command_finished"),
    commandId: Id,
    state: z.enum(["exited", "killed"]),
    exitCode: z.int().optional(),
    killedReason: z.enum(DESKTOP_BACKGROUND_KILLED_REASON_VALUES).optional(),
    endedAt: IsoTime,
    /** 归属与摘要（镜像里没有这条时 DO 据此补行再记终态）。 */
    command: BackgroundCommandSchema.optional(),
  }),
  /** 零内容遥测（§9）：字段白名单之外的一律丢弃，不带路径 / host / URL / 命令 / 节点名。 */
  z.object({
    type: z.literal("telemetry"),
    appVersion: z.string().min(1).max(64),
    osVersion: z.string().min(1).max(64),
    signals: z.array(DesktopTelemetrySignalSchema).max(100),
  }),
  /** 扫码钉住的结论（DO 据此回手机的结果页）；写入与否以镜像为准，这一帧只是给手机看的说明。 */
  z.object({
    type: z.literal("approver_pair_result"),
    pairingId: Id,
    outcome: z.enum(DESKTOP_APPROVER_PAIRING_OUTCOMES),
  }),
  /** 「待上报」事故（如 `debug_launch_rejected`，ADR-0273 §5）：下次正常启动由执行器补报。 */
  z.object({
    type: z.literal("pending_incidents"),
    incidents: z.array(z.object({ code: z.string().min(1).max(64), at: IsoTime })).max(50),
  }),
]);
