import type { ChainAgent } from "@sigla/users/server";

/**
 * 读 master 的链上 agent 列表（HL info `extraAgents`，只读、公开）。官方 info 页未列这个 type，形状取自
 * SIGLA-1700 mainnet 实测（nktkas SDK `info.extraAgents`）：`[{ address, name, validUntil }]`，unnamed 的 name 为空串，
 * 到期未剪枝的 agent 仍在列且仍占名额（docs/spikes/hl-named-agent-mainnet-cap/FINDINGS.md）。
 * 读失败抛错：预检 fail closed（路由回 5xx），不把「读不到」当成「有空位」。
 */
export async function fetchExtraAgents(
  apiUrl: string,
  user: string,
  fetcher: typeof fetch = fetch,
): Promise<readonly ChainAgent[]> {
  const response = await fetcher(`${apiUrl}/info`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "extraAgents", user }),
  });
  if (!response.ok) throw new Error(`hl extraAgents ${response.status}`);
  const body: unknown = await response.json();
  if (!Array.isArray(body)) throw new Error("hl extraAgents: unexpected shape");
  return body.map((item: unknown) => {
    const agent = item as { address?: unknown; name?: unknown };
    if (typeof agent.address !== "string" || typeof agent.name !== "string")
      throw new Error("hl extraAgents: unexpected item");
    return { address: agent.address, name: agent.name };
  });
}
