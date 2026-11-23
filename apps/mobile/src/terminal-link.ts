import {
  readTerminalLink,
  terminalHref,
  type TerminalReference,
} from "@herdbeat/terminals/contract";

export interface TerminalLink {
  origin: string;
  reference: TerminalReference;
  href: string;
}

export function openTerminalLink(input: string): TerminalLink | undefined {
  try {
    let url = new URL(input.trim());
    if (url.protocol === "herdbeat:" && url.hostname === "observe") {
      const links = url.searchParams.getAll("link");
      if (links.length !== 1 || !links[0]) return;
      url = new URL(links[0]);
    }
    const local =
      __DEV__ && url.protocol === "http:" && url.hostname === "127.0.0.1";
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
        origin: url.origin,
        reference: target.reference,
        href: url.origin + terminalHref(target.reference),
      };
  } catch {
    return;
  }
}
