import {
  browserActAction,
  browserReadAction,
  browserScreenshotAction,
  browserTabsAction,
  commandListAction,
  commandOutputAction,
  commandStopAction,
  copyToComputerAction,
  decodeBrowserActParams,
  decodeDesktopBackgroundParams,
  decodeDesktopFileParams,
  decodeDesktopRunParams,
  desktopActionHash,
  listFilesAction,
  readFileAction,
  runAction,
  writeFileAction,
  type DesktopBrowserAction,
  type DesktopNodeDownFrame,
} from "@sigla/execution-target/server";

/**
 * 结构化动作复验（规格 `docs/bot/desktop-node.md` §3.1 / §4.3，ADR-0274 §3）：只认浏览器四件与文件三件、本节点、同一工具调用，
 * 按类别从精确参数重建动作并本机重算 `actionHash`——确认窗给用户看的就是 DO 哈希过的那一份。
 *
 * 纯函数（只依赖 `@sigla/execution-target/server` 的构造器与哈希），放在核心外面免得 `executorCore.ts` 继续长。
 */

/** 复验通过的结构化动作。 */
export type VerifiedAction =
  | { readonly category: "browser_tabs" }
  | {
      readonly category: "browser_read";
      readonly params: { readonly tabId: string | null; readonly url: string | null };
    }
  | { readonly category: "browser_screenshot"; readonly tabId: string }
  | {
      readonly category: "browser_act";
      readonly tabId: string;
      readonly action: DesktopBrowserAction;
    }
  | { readonly category: "list_files"; readonly dir: string; readonly glob: string | null }
  | {
      readonly category: "read_file";
      readonly path: string;
      readonly offset: number | null;
      readonly limit: number | null;
    }
  | { readonly category: "write_file"; readonly path: string; readonly content: string }
  | { readonly category: "copy_to_computer"; readonly path: string }
  | {
      readonly category: "run";
      readonly command: string;
      readonly cwd: string | null;
      readonly timeoutSec: number | null;
      /** 后台命令（SIGLA-2256）：立即返回，命令继续跑。 */
      readonly background: boolean;
    }
  /** 后台命令的读 / 停 / 列（不确认）。 */
  | {
      readonly category: "command_output";
      readonly commandId: string;
      readonly cursor: number | null;
    }
  | { readonly category: "command_stop"; readonly commandId: string }
  | { readonly category: "command_list" };

/** 后台命令的读 / 停 / 列：不走确认（ADR-0277 §5）。 */
export type VerifiedBackgroundQuery = Extract<
  VerifiedAction,
  { readonly category: "command_output" | "command_stop" | "command_list" }
>;

export function isBackgroundQuery(action: VerifiedAction): action is VerifiedBackgroundQuery {
  return (
    action.category === "command_output" ||
    action.category === "command_stop" ||
    action.category === "command_list"
  );
}

/** 文件三件（走沙箱启动器）。 */
export type VerifiedFileAction = Extract<
  VerifiedAction,
  { readonly category: "list_files" | "read_file" | "write_file" }
>;

export function isFileAction(action: VerifiedAction): action is VerifiedFileAction {
  return (
    action.category === "list_files" ||
    action.category === "read_file" ||
    action.category === "write_file"
  );
}

/** 复制到云电脑（SIGLA-2257）：H2 预判 / 确认与文件三件同一套，执行多一步经沙箱读字节再分片上行。 */
export type VerifiedCopyAction = Extract<VerifiedAction, { readonly category: "copy_to_computer" }>;

export function isCopyAction(action: VerifiedAction): action is VerifiedCopyAction {
  return action.category === "copy_to_computer";
}

/** 路径类动作：文件三件 + 复制（共享 H2 预判与确认参数区）。 */
export type VerifiedPathAction = VerifiedFileAction | VerifiedCopyAction;

export function isPathAction(action: VerifiedAction): action is VerifiedPathAction {
  return isFileAction(action) || isCopyAction(action);
}

type BrowserReadParams = { readonly tabId: string | null; readonly url: string | null };

export async function verifyAction(
  frame: Extract<DesktopNodeDownFrame, { type: "dispatch" }>,
  nodeId: string,
): Promise<VerifiedAction | null> {
  const { category, params, nodeId: actionNodeId, toolCallId, actionHash } = frame.action;
  if (typeof category !== "string" || typeof actionHash !== "string") return null;
  if (actionNodeId !== nodeId || toolCallId !== frame.toolCallId) return null;
  const expected = await rebuilt(category, params, { nodeId, toolCallId: frame.toolCallId });
  if (expected === null || expected.hash !== actionHash) return null;
  return expected.action;
}

/** 按类别从参数重建结构化动作并算哈希（与 DO 的 `*Action` 构造器逐字节一致）。 */
async function rebuilt(
  category: string,
  params: unknown,
  base: { readonly nodeId: string; readonly toolCallId: string },
): Promise<{ readonly action: VerifiedAction; readonly hash: string } | null> {
  switch (category) {
    case "browser_tabs": {
      if (!isActionParams(params) || Object.keys(params).length !== 0) return null;
      const action = browserTabsAction(base);
      return { action: { category: "browser_tabs" }, hash: await desktopActionHash(action) };
    }
    case "browser_read": {
      if (!isBrowserReadParams(params)) return null;
      const action = browserReadAction({
        ...(params.tabId === null ? {} : { tabId: params.tabId }),
        ...(params.url === null ? {} : { url: params.url }),
        ...base,
      });
      return {
        action: { category: "browser_read", params },
        hash: await desktopActionHash(action),
      };
    }
    case "browser_screenshot": {
      if (!isTabParams(params)) return null;
      const action = browserScreenshotAction({ tabId: params.tabId, ...base });
      return {
        action: { category: "browser_screenshot", tabId: params.tabId },
        hash: await desktopActionHash(action),
      };
    }
    case "browser_act": {
      if (!isActionParams(params)) return null;
      const decoded = decodeBrowserActParams(params);
      if (decoded === null) return null;
      const action = browserActAction({
        tabId: decoded.tabId,
        action: decoded.action,
        ...base,
      });
      return {
        action: { category: "browser_act", tabId: decoded.tabId, action: decoded.action },
        hash: await desktopActionHash(action),
      };
    }
    case "list_files":
    case "read_file":
    case "write_file":
    case "copy_to_computer": {
      if (!isActionParams(params)) return null;
      const decoded = decodeDesktopFileParams(category, params);
      if (decoded === null) return null;
      const action =
        decoded.category === "list_files"
          ? listFilesAction({
              dir: decoded.dir,
              ...(decoded.glob === null ? {} : { glob: decoded.glob }),
              ...base,
            })
          : decoded.category === "read_file"
            ? readFileAction({
                path: decoded.path,
                ...(decoded.offset === null ? {} : { offset: decoded.offset }),
                ...(decoded.limit === null ? {} : { limit: decoded.limit }),
                ...base,
              })
            : decoded.category === "write_file"
              ? writeFileAction({ path: decoded.path, content: decoded.content, ...base })
              : copyToComputerAction({ path: decoded.path, ...base });
      return { action: decoded, hash: await desktopActionHash(action) };
    }
    case "run": {
      if (!isActionParams(params)) return null;
      const decoded = decodeDesktopRunParams(category, params);
      if (decoded === null) return null;
      const action = runAction({
        command: decoded.command,
        ...(decoded.cwd === null ? {} : { cwd: decoded.cwd }),
        ...(decoded.timeoutSec === null ? {} : { timeoutSec: decoded.timeoutSec }),
        ...(decoded.background ? { background: true } : {}),
        ...base,
      });
      return { action: decoded, hash: await desktopActionHash(action) };
    }
    case "command_output":
    case "command_stop":
    case "command_list": {
      if (!isActionParams(params)) return null;
      const decoded = decodeDesktopBackgroundParams(category, params);
      if (decoded === null) return null;
      const action =
        decoded.category === "command_output"
          ? commandOutputAction({
              commandId: decoded.commandId,
              ...(decoded.cursor === null ? {} : { cursor: decoded.cursor }),
              ...base,
            })
          : decoded.category === "command_stop"
            ? commandStopAction({ commandId: decoded.commandId, ...base })
            : commandListAction(base);
      return { action: decoded, hash: await desktopActionHash(action) };
    }
    default:
      return null;
  }
}

function isBrowserReadParams(value: unknown): value is BrowserReadParams {
  if (typeof value !== "object" || value === null) return false;
  const { tabId, url } = value as Record<string, unknown>;
  const ok = (field: unknown) => field === null || typeof field === "string";
  return ok(tabId) && ok(url) && (tabId === null) !== (url === null);
}

function isTabParams(value: unknown): value is { readonly tabId: string } {
  if (typeof value !== "object" || value === null) return false;
  const { tabId } = value as Record<string, unknown>;
  return typeof tabId === "string" && tabId !== "";
}

/** 结构化参数只认字符串 / null（与 `DesktopAction.params` 同形）。 */
function isActionParams(value: unknown): value is Readonly<Record<string, string | null>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value).every((item) => item === null || typeof item === "string");
}
