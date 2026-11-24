import {
  readTerminalLink,
  terminalHref,
  type TerminalReference,
} from "@herdbeat/terminals/contract";

// 终端链接：账号下经中继打开的电脑
// `herdbeat://remote?service=<服务>&remote=<环境 id>&environment=…&core=…&terminal=…`。
// 深链带入和冷启动恢复上次打开的终端都用它；直连环境地址不再支持。

export interface TerminalLink {
  service: URL;
  environmentId: string;
  reference: TerminalReference;
  href: string;
}

const RELAY_LINK = "herdbeat://remote";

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
  if (url.protocol !== "herdbeat:" || url.hostname !== "remote") return;
  // 只打开本 App 当前登录的服务下的电脑；别的服务地址不在这里切换。
  if (!service || url.searchParams.getAll("service").join() !== service.origin) return;
  const remote = url.searchParams.getAll("remote");
  if (remote.length !== 1 || !remote[0]) return;
  const target = readTerminalLink(url.search);
  if (target.kind !== "terminal") return;
  return terminalLink(service, remote[0], target.reference);
}
