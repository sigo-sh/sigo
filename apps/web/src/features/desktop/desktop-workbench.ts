import { accountProviderSchema } from "@sigo/accounts/contract";
import type {
  DesktopPageZoom,
  DesktopShortcutResult,
  DesktopShortcutSnapshot,
} from "@sigo/keymap/desktop-contract";
import { accountEnvironmentsSchema, type DeviceKey } from "@sigo/relay/contract";
import { z } from "zod";

/**
 * Host 接口（ADR-0014）：桌面 preload 给出的 `window.desktopWorkbench`，只含原生壳能力（标题栏、菜单快捷键截获、
 * 开机自启、Companion 进程生命周期）和留在主进程的桌面账号会话（PKCE + 深链登录、账号 Bearer 不出主进程，
 * 经它代办中继放行凭据、grant 与「添加手机」的登录交接）。环境能力一律经同源 `/api` 由 Companion 提供，不进这里；
 * 本机环境 id 来自页面上的本机环境标记。
 */
export interface DesktopWorkbench {
  /** 所配的账号服务 origin（未校验，未配置时 undefined）；经中继打开其他电脑时连它（SIGO-167）。 */
  service: unknown;
  /** 这台电脑的名字（未校验）：经中继接入其他电脑时自报的设备名。 */
  deviceName: unknown;
  /** `inset`：macOS 窗口没有系统标题栏，红绿灯压在页面左上角，页面要留位置并给出拖动区。 */
  titleBar: "inset" | "native";
  /**
   * 终端 Host（ADR-0017）：`connect` 向主进程要一条 Host 端口，端口随后以 `{sigo: "terminal-host-port"}` 消息投到
   * window（contextBridge 传不了 MessagePort）；`onStatusChange` 推送 Host 子进程的运行/重启/停止状态。
   * 见 `terminal-host.ts`。
   */
  terminalHost: {
    connect(): void;
    onStatusChange?: (listener: (status: unknown) => void) => () => void;
  };
  shortcuts: {
    sync(snapshot: DesktopShortcutSnapshot): Promise<void>;
    result(result: DesktopShortcutResult): Promise<void>;
    zoom?: (action: DesktopPageZoom) => Promise<void>;
    onCommand(listener: (command: unknown) => void): () => void;
  };
  clipboard: {
    read(): Promise<unknown>;
    readText(): Promise<unknown>;
    writeText(text: string): Promise<void>;
  };
  account(): Promise<unknown>;
  signIn(provider: string): Promise<void>;
  cancelSignIn(): Promise<void>;
  signOut(): Promise<void>;
  /** 「我的电脑」；未登录时为 undefined。 */
  environments(): Promise<unknown>;
  /**
   * 经中继打开账号下其他电脑要的账号材料（SIGO-167）：账号 Bearer 不出主进程。`credential` 回账号 JWT 或
   * null（未登录）；`grant` 回 `{grant}` 或 `{refused: "not_in_account"}`。
   */
  relay: {
    credential(): Promise<unknown>;
    grant(environmentId: string, key: DeviceKey): Promise<unknown>;
  };
  /**
   * 「添加手机」的一次性登录交接凭据（连同服务与账号显示名）；未登录或这台电脑没挂到账号时为 undefined。
   * ticket 由窗口经 Companion API 要，二维码在渲染进程拼。
   */
  addDeviceLogin: { issue(): Promise<unknown>; cancel(token: string): Promise<void> };
  /**
   * 本机 Companion 的生命周期（宿主托管的 utility process）在服务与否变化时回调，`serving` 未校验；返回取消订阅。
   * Companion 的状态本身（由谁运行）经本机 API `/api/companion` 读。
   */
  onCompanionChange(listener: (serving: unknown) => void): () => void;
  /** 主进程托管的 Companion 与终端 Host 退出/重启脱敏诊断日志（经 IPC 获取，供连接日志对话框合并展示）。 */
  processLog?: () => Promise<unknown>;
  /** 「开机时在后台启动 Sigo」：读写系统登录项。 */
  loginItem: { state(): Promise<unknown>; set(openAtLogin: boolean): Promise<unknown> };
  /** 开机启动开关随账号自动改变时回调；返回取消订阅。 */
  onLoginItemChange(listener: () => void): () => void;
  /** 主进程账号状态变化时回调；返回取消订阅。 */
  onAccountChange(listener: () => void): () => void;
}

declare global {
  interface Window {
    desktopWorkbench?: DesktopWorkbench;
  }
}

/** 读 preload 给出的桌面 bridge；只在启动入口和 router context 识别壳时调用。构建期预渲染没有 `window`。 */
export function readDesktopBridge(): DesktopWorkbench | undefined {
  return typeof window === "undefined" ? undefined : window.desktopWorkbench;
}

/** 桌面主进程经 IPC 给出的账号状态（不含凭据）；渲染端仍按外部输入校验。 */
export const desktopAccountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unavailable") }),
  z.object({
    kind: z.literal("signed_out"),
    providers: z.array(accountProviderSchema),
    failed: z.enum(["sign_in_failed", "service_unreachable"]).optional(),
    /** 这台电脑已挂到账号（如 `sigo login`），但桌面没有账号会话。 */
    linked: z.object({ server: z.string() }).optional(),
  }),
  z.object({ kind: z.literal("signing_in"), provider: accountProviderSchema }),
  z.object({
    kind: z.literal("signed_in"),
    account: z.object({ name: z.string(), email: z.string() }),
    provider: accountProviderSchema.optional(),
    server: z.string(),
    link: z.enum(["linked", "quota_reached", "environment_taken", "failed"]),
    quota: z.number().int().positive().optional(),
  }),
]);
export type DesktopAccountState = z.infer<typeof desktopAccountSchema>;

/** 「我的电脑」：账号下的电脑与配额，`self` 是这台电脑。 */
export const desktopEnvironmentsSchema = accountEnvironmentsSchema
  .extend({
    environments: z.array(
      accountEnvironmentsSchema.shape.environments.element.extend({ self: z.boolean() }),
    ),
  })
  .optional();
export type DesktopEnvironments = NonNullable<z.infer<typeof desktopEnvironmentsSchema>>;

/** 开机启动开关的当前值（以系统登录项为准）。 */
export const desktopLoginItemSchema = z.object({ openAtLogin: z.boolean() });
