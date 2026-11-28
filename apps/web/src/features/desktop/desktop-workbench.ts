import { accountProviderSchema } from "@sigo/accounts/contract";
import { accountEnvironmentsSchema, type DeviceKey } from "@sigo/relay/contract";
import { z } from "zod";

export interface DesktopWorkbench {
  /** 本机的环境 id（主进程经 preload 给出，未校验）；工作台按它打开本机的 `/computers/$environmentId`。 */
  environmentId: unknown;
  /** 所配的账号服务 origin（未校验，未配置时 undefined）；经中继打开其他电脑时连它（SIGO-167）。 */
  service: unknown;
  /** 这台电脑的名字（未校验）：经中继接入其他电脑时自报的设备名。 */
  deviceName: unknown;
  /** `inset`：macOS 窗口没有系统标题栏，红绿灯压在页面左上角，页面要留位置并给出拖动区。 */
  titleBar: "inset" | "native";
  /** 主进程截获的快捷键 id（未校验）；返回取消订阅。 */
  onShortcut(listener: (id: unknown) => void): () => void;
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
