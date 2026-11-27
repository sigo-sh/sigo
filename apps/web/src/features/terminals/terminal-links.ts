import { terminalReferenceSchema, type TerminalReference } from "@sigo/terminals/contract";
import { z } from "zod";

// 终端查看页 `/computers/$environmentId/terminals/$coreId/$terminalId` 的路径参数与应用内链接（ADR-0011）。
// 工作台、Inbox、命令面板和设置页的返回都用这里给出的路由参数交给 router 的 `Link` / `navigate`；
// `service` 由根路由的 retainSearchParams 自动带上。末段是终端地址（如 `t7`），不带扩展名，桌面协议才回退到 SPA 壳。

export const TERMINAL_ROUTE = "/computers/$environmentId/terminals/$coreId/$terminalId" as const;

/** 路径参数：core id 与终端地址，取值约束与 `TerminalReference` 同一份。 */
export const terminalParamsSchema = z.object({
  coreId: terminalReferenceSchema.shape.coreId,
  terminalId: terminalReferenceSchema.shape.address,
});
export type TerminalParams = z.infer<typeof terminalParamsSchema>;

/** 某个终端的查看页（在所在电脑的工作台里打开）；空间选择不带过去。 */
export function terminalLink(reference: TerminalReference) {
  return {
    to: TERMINAL_ROUTE,
    params: {
      environmentId: reference.environmentId,
      coreId: reference.coreId,
      terminalId: reference.address,
    },
    search: {},
  };
}

/** 路由参数还原成终端引用；参数不合法时为 undefined。 */
export function terminalFromParams(params: {
  environmentId?: string | undefined;
  coreId?: string | undefined;
  terminalId?: string | undefined;
}): TerminalReference | undefined {
  const parsed = terminalReferenceSchema.safeParse({
    environmentId: params.environmentId,
    coreId: params.coreId,
    address: params.terminalId,
  });
  return parsed.success ? parsed.data : undefined;
}
