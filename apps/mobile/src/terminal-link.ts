import {
  readTerminalLink,
  terminalHref,
  type TerminalReference,
} from "@herdbeat/terminals/contract";

// 终端链接有两种：直连环境的 HTTPS 地址（邀请码配对，旧路径），以及账号下经中继打开的电脑
// `herdbeat://remote?service=<服务>&remote=<环境 id>&environment=…&core=…&terminal=…`。
// 后者也用来在冷启动时恢复上次打开的终端。

export type TerminalLink =
  | { kind: "direct"; origin: string; reference: TerminalReference; href: string }
  | {
      kind: "relay";
      service: URL;
      environmentId: string;
      reference: TerminalReference;
      href: string;
    };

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

function openRelayLink(url: URL, service: URL | undefined): TerminalLink | undefined {
  // 只打开本 App 当前登录的服务下的电脑；别的服务地址不在这里切换。
  if (!service || url.searchParams.getAll("service").join() !== service.origin) return;
  const remote = url.searchParams.getAll("remote");
  if (remote.length !== 1 || !remote[0]) return;
  const target = readTerminalLink(url.search);
  if (target.kind !== "terminal") return;
  return {
    kind: "relay",
    service,
    environmentId: remote[0],
    reference: target.reference,
    href: relayTerminalHref(service, remote[0], target.reference),
  };
}

/** 读用户粘贴、深链带入或本机记住的终端链接；不合法时返回 undefined。 */
export function openTerminalLink(
  input: string,
  service: URL | undefined,
): TerminalLink | undefined {
  try {
    let url = new URL(input.trim());
    if (url.protocol === "herdbeat:" && url.hostname === "remote")
      return openRelayLink(url, service);
    if (url.protocol === "herdbeat:" && url.hostname === "observe") {
      const links = url.searchParams.getAll("link");
      if (links.length !== 1 || !links[0]) return;
      url = new URL(links[0]);
    }
    const local = __DEV__ && url.protocol === "http:" && url.hostname === "127.0.0.1";
    if (
      (!local && url.protocol !== "https:") ||
      url.username ||
      url.password ||
      url.pathname !== "/"
    )
      return;

    const target = readTerminalLink(url.search);
    if (target.kind === "terminal")
      return {
        kind: "direct",
        origin: url.origin,
        reference: target.reference,
        href: url.origin + terminalHref(target.reference),
      };
  } catch {
    return;
  }
}
