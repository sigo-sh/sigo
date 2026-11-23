/** 登录 / 未登录跳转的纯函数（SIG-262）：`next` 只接受站内绝对路径，挡掉协议相对地址。 */

export function currentOpsPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}

export function safeOpsNext(raw: string | null): string {
  if (raw === null || raw === "" || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  if (raw.includes("\\")) return "/";
  return raw.startsWith("/login") ? "/" : raw;
}

export function loginHref(next: string): string {
  return `/login?next=${encodeURIComponent(next)}`;
}

export function enrollHref(next: string): string {
  return `/enroll?next=${encodeURIComponent(next)}`;
}
