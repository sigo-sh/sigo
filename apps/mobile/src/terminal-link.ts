import { readTerminalLink, terminalHref, type TerminalReference } from "@sigo/terminals/contract";

// 终端链接：账号下经中继打开的电脑
// `sigo://remote?service=<服务>&remote=<环境 id>&environment=…&core=…&terminal=…`。
// 深链带入和冷启动恢复上次打开的终端都用它；直连环境地址不再支持。

export interface TerminalLink {
  service: URL;
  environmentId: string;
  reference: TerminalReference;
  href: string;
}

/**
 * 终端页副标题的已知上下文：工作目录最后一段和电脑名。core 没有终端到 Space 的映射，
 * `folder` 只是 cwd 的目录名，不能当 Space 名用；深链和冷启动没有它会回落到地址 · core。
 */
export interface TerminalPlace {
  readonly folder?: string;
  readonly computer?: string;
}

/** 页头副标题：有工作目录写「目录 · 电脑」，没有就写「地址 · core」。 */
export function terminalPlaceSubtitle(
  place: TerminalPlace | undefined,
  address: string,
  coreId: string,
): string {
  const folder = place?.folder;
  if (!folder) return `${address} · ${coreId}`;
  return place?.computer ? `${folder} · ${place.computer}` : folder;
}

const RELAY_LINK = "sigo://remote";

export function relayTerminalHref(
  service: URL,
  environmentId: string,
  reference: TerminalReference,
): string {
  const query = new URLSearchParams(terminalHref(reference).slice(2));
  query.set("service", service.origin);
  query.set("remote", environmentId);
  return `${RELAY_LINK}?${query.toString()}`;
}

/** 某台电脑上某个终端的链接。 */
export function terminalLink(
  service: URL,
  environmentId: string,
  reference: TerminalReference,
): TerminalLink {
  return {
    service,
    environmentId,
    reference,
    href: relayTerminalHref(service, environmentId, reference),
  };
}

/** 读深链带入或本机记住的终端链接；不合法或不属于当前服务时返回 undefined。 */
export function openTerminalLink(
  input: string,
  service: URL | undefined,
): TerminalLink | undefined {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return;
  }
  if (url.protocol !== "sigo:" || url.hostname !== "remote") return;
  // 只打开本 App 当前登录的服务下的电脑；别的服务地址不在这里切换。
  if (!service || url.searchParams.getAll("service").join() !== service.origin) return;
  const remote = url.searchParams.getAll("remote");
  if (remote.length !== 1 || !remote[0]) return;
  const target = readTerminalLink(url.search);
  if (target.kind !== "terminal") return;
  return terminalLink(service, remote[0], target.reference);
}

/**
 * 重开同一个终端时复用现有 link 对象：观察流按 href 认终端，新对象会让终端页重建观察流、
 * 清掉接管回执和进行中的发送（SIGO-202 A3）。href 不同才换成新对象。
 */
export function reuseTerminalLink(
  current: TerminalLink | undefined,
  next: TerminalLink | undefined,
): TerminalLink | undefined {
  return current?.href === next?.href ? current : next;
}
