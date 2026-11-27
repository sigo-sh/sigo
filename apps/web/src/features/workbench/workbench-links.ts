import { terminalReferenceSchema, type TerminalReference } from "@sigo/terminals/contract";
import { z } from "zod";

// 环境工作台 `/computers/$environmentId` 的 search 与应用内链接。侧栏选空间、Inbox、⌘K 和「我的电脑」都用这里
// 给出的路由参数交给 router 的 `Link` / `navigate`，`service` 由根路由的 retainSearchParams 自动带上。

/** search 里的 id：地址栏里全数字的值会被 search 解析成数字，先转回字符串再校验。 */
const searchId = z
  .preprocess(
    (value) => (typeof value === "number" || typeof value === "boolean" ? String(value) : value),
    z.string().min(1).max(256),
  )
  .optional()
  .catch(undefined);

/**
 * - `space` + `core`：主区选中的空间及其所在 core；
 * - `terminal` + `core`：单个终端页（过渡：SIGO-125 改成 `/terminals/$coreId/$terminalId` 子路由后删除）；
 * - `view`：设置页（过渡：SIGO-124 改成 `/settings/$section` 后删除）。
 * 非法值丢掉，回落到工作台默认页，不白屏。
 */
export const workbenchSearchSchema = z.object({
  space: searchId,
  core: searchId,
  terminal: searchId,
  view: z.enum(["general", "appearance", "account", "devices"]).optional().catch(undefined),
});
export type WorkbenchSearch = z.infer<typeof workbenchSearchSchema>;
export type SettingsView = NonNullable<WorkbenchSearch["view"]>;

export type WorkbenchView =
  | { readonly kind: "directory"; readonly space: { coreId: string; spaceId: string } | undefined }
  | { readonly kind: "terminal"; readonly reference: TerminalReference }
  | { readonly kind: "invalid" };

/** 主区显示什么：选中的空间（没有时由侧栏选第一个）、单个终端，或已失效的终端链接。 */
export function readWorkbenchView(environmentId: string, search: WorkbenchSearch): WorkbenchView {
  if (search.terminal !== undefined) {
    const parsed = terminalReferenceSchema.safeParse({
      environmentId,
      coreId: search.core,
      address: search.terminal,
    });
    return parsed.success ? { kind: "terminal", reference: parsed.data } : { kind: "invalid" };
  }
  return {
    kind: "directory",
    space: search.space && search.core ? { coreId: search.core, spaceId: search.space } : undefined,
  };
}

const WORKBENCH = "/computers/$environmentId" as const;

/** 某台电脑的工作台（不指定空间时由侧栏选第一个）。 */
export function workbenchLink(environmentId: string) {
  return { to: WORKBENCH, params: { environmentId }, search: {} };
}

/** 某台电脑上的某个空间。 */
export function spaceLink(environmentId: string, coreId: string, spaceId: string) {
  return { to: WORKBENCH, params: { environmentId }, search: { core: coreId, space: spaceId } };
}

/** 某个终端（所在电脑的工作台里打开）。 */
export function terminalLink(reference: TerminalReference) {
  return {
    to: WORKBENCH,
    params: { environmentId: reference.environmentId },
    search: { core: reference.coreId, terminal: reference.address },
  };
}

/** 设置页（过渡：SIGO-124 改成 `/settings/$section`）。 */
export function settingsLink(environmentId: string, view: SettingsView) {
  return { to: WORKBENCH, params: { environmentId }, search: { view } };
}
