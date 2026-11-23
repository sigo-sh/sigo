/**
 * 运营台 URL 路由（SIGLA-2344）：每页与详情都能直链打开（申诉「原处置人直链只读」依赖它）。
 * 页面不多、无数据加载器需求，用 History API 自带的 pathname 即可：`useOpsPath()` 订阅地址，`navigateOps()` 推一条历史。
 * 静态托管配了 SPA 回落（wrangler `not_found_handling`），深链刷新照样回到 index.html。
 */
import { useSyncExternalStore } from "react";

const NAVIGATE_EVENT = "ops:navigate";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  window.addEventListener(NAVIGATE_EVENT, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(NAVIGATE_EVENT, onChange);
  };
}

export function useOpsPath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}

export function navigateOps(path: string): void {
  if (path === window.location.pathname) return;
  window.history.pushState(null, "", path);
  window.dispatchEvent(new Event(NAVIGATE_EVENT));
  window.scrollTo(0, 0);
}

export type OpsRoute =
  | { readonly page: "reports" }
  | { readonly page: "report"; readonly reportId: string }
  | { readonly page: "appeals" }
  | { readonly page: "appeal"; readonly appealId: string }
  | { readonly page: "users" }
  | { readonly page: "user"; readonly userId: string }
  | { readonly page: "groups" }
  | { readonly page: "group"; readonly groupId: string }
  | { readonly page: "virtual-group"; readonly groupKey: string }
  | { readonly page: "bindings" }
  | { readonly page: "templates" }
  | { readonly page: "lists" }
  | { readonly page: "operators" }
  | { readonly page: "audit" }
  | { readonly page: "login" }
  | { readonly page: "enroll" }
  | { readonly page: "not-found" };

const SIMPLE = new Set([
  "reports",
  "appeals",
  "users",
  "groups",
  "bindings",
  "templates",
  "lists",
  "operators",
  "audit",
]);

/** 坏转义（`%E0` 之类）不抛 `URIError`：当作解不出来的段，整条路由按 not found。 */
function safeDecode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** `/` 落到 Reports；`/auto-groups/<x>` 是 Bindings / Templates 两页。坏深链 = not found，不白屏。 */
export function matchOpsRoute(pathname: string): OpsRoute {
  const decoded = pathname
    .split("/")
    .filter((part) => part !== "")
    .map(safeDecode);
  if (decoded.some((part) => part === null)) return { page: "not-found" };
  const parts = decoded.filter((part) => part !== null);
  if (parts.length === 0) return { page: "reports" };
  const [head, second] = parts;
  if (parts.length === 2 && head === "reports" && second !== undefined)
    return { page: "report", reportId: second };
  if (parts.length === 2 && head === "appeals" && second !== undefined)
    return { page: "appeal", appealId: second };
  if (parts.length === 2 && head === "users" && second !== undefined)
    return { page: "user", userId: second };
  // 虚群没有 groupId（ADR-0280 §4）：按群键直链 `/groups/key/<群键>`。
  if (parts.length === 3 && head === "groups" && second === "key" && parts[2] !== undefined)
    return { page: "virtual-group", groupKey: parts[2] };
  if (parts.length === 2 && head === "groups" && second !== undefined)
    return { page: "group", groupId: second };
  if (
    parts.length === 2 &&
    head === "auto-groups" &&
    (second === "bindings" || second === "templates")
  )
    return { page: second };
  if (parts.length === 1 && head === "login") return { page: "login" };
  if (parts.length === 1 && head === "enroll") return { page: "enroll" };
  if (parts.length === 1 && head !== undefined && SIMPLE.has(head))
    return {
      page: head as Exclude<
        OpsRoute["page"],
        "report" | "appeal" | "user" | "group" | "virtual-group" | "login" | "enroll" | "not-found"
      >,
    };
  return { page: "not-found" };
}

export const opsPaths = {
  reports: "/reports",
  report: (reportId: string) => `/reports/${encodeURIComponent(reportId)}`,
  appeals: "/appeals",
  appeal: (appealId: string) => `/appeals/${encodeURIComponent(appealId)}`,
  users: "/users",
  user: (userId: string) => `/users/${encodeURIComponent(userId)}`,
  groups: "/groups",
  group: (groupId: string) => `/groups/${encodeURIComponent(groupId)}`,
  virtualGroup: (groupKey: string) => `/groups/key/${encodeURIComponent(groupKey)}`,
  bindings: "/auto-groups/bindings",
  templates: "/auto-groups/templates",
  lists: "/lists",
  operators: "/operators",
  audit: "/audit",
  login: "/login",
  enroll: "/enroll",
} as const;
