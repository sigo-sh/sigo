import { isRelayId } from "@herdbeat/relay/contract";

export type Route =
  | { role: "discovery" }
  | { role: "browser" | "companion"; id: string }
  | { role: "tunnel"; id: string; tunnelId: string };

export function matchRoute(url: URL): Route | undefined {
  if (url.pathname === "/v1/environments") return { role: "discovery" };
  const [, version, collection, id, role, tunnelId, extra] = url.pathname.split("/");
  if (version !== "v1" || collection !== "environments" || !isRelayId(id) || extra !== undefined)
    return;
  if ((role === "browser" || role === "companion") && tunnelId === undefined) return { role, id };
  if (role === "tunnel" && isRelayId(tunnelId)) return { role, id, tunnelId };
}
