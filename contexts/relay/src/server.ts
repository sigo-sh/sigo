interface EnvironmentLink {
  publicKey: string;
}

interface EnvironmentLinkStorage {
  get<T>(key: string): Promise<T | undefined>;
  list<T>(options: { prefix: string; limit?: number }): Promise<Map<string, T>>;
  put<T>(key: string, value: T): Promise<void>;
}

const prefix = "environment:";
const MAX_ENVIRONMENTS = 32;

export async function linkEnvironment(
  storage: EnvironmentLinkStorage,
  id: string,
  publicKey: string,
) {
  const key = prefix + id;
  const existing = await storage.get<EnvironmentLink>(key);
  if (existing)
    return existing.publicKey === publicKey ? "linked" : "different_key";
  const links = await storage.list({ prefix, limit: MAX_ENVIRONMENTS });
  if (links.size >= MAX_ENVIRONMENTS) return "quota_reached";
  await storage.put(key, { publicKey } satisfies EnvironmentLink);
  return "linked";
}

export async function listEnvironmentLinks(
  storage: Pick<EnvironmentLinkStorage, "list">,
) {
  const links = await storage.list<EnvironmentLink>({ prefix });
  return [...links.keys()].map((key) => key.slice(prefix.length));
}
