import { z } from "zod";

// 环境工作台 `/computers/$environmentId` 的 search 与应用内链接。侧栏选空间、Inbox、⌘K 和「我的电脑」都用这里
// 给出的路由参数交给 router 的 `Link` / `navigate`，`service` 由根路由的 retainSearchParams 自动带上。
// 单个终端是嵌套的子路由（见 ../terminals/terminal-links.ts）。

/** search 里的 id：地址栏里全数字的值会被 search 解析成数字，先转回字符串再校验。 */
export const searchId = z
  .preprocess(
    (value) => (typeof value === "number" || typeof value === "boolean" ? String(value) : value),
    z.string().min(1).max(256),
  )
  .optional()
  .catch(undefined);

/** `space` + `core`：主区选中的空间及其所在 core。非法值丢掉，回落到工作台默认页，不白屏。 */
export const workbenchSearchSchema = z.object({
  space: searchId,
  core: searchId,
});
export type WorkbenchSearch = z.infer<typeof workbenchSearchSchema>;

const WORKBENCH = "/computers/$environmentId" as const;

/** 某台电脑的工作台（不指定空间时由侧栏选第一个）；设置页的返回按钮带回进入设置前的空间。 */
export function workbenchLink(
  environmentId: string,
  space?: { core?: string | undefined; space?: string | undefined },
) {
  return {
    to: WORKBENCH,
    params: { environmentId },
    search: {
      ...(space?.core && { core: space.core }),
      ...(space?.space && { space: space.space }),
    },
  };
}

/** 某台电脑上的某个空间。 */
export function spaceLink(environmentId: string, coreId: string, spaceId: string) {
  return { to: WORKBENCH, params: { environmentId }, search: { core: coreId, space: spaceId } };
}
