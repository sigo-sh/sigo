import {
  botPresenceSnapshotPath,
  botPresenceSnapshotResponseSchema,
  botReadSnapshotPath,
  botReadSnapshotResponseSchema,
  CLOUD_ENVIRONMENTS_PATH,
  CLOUD_USAGE_PATH,
  cloudEnvironmentMigrationExportPath,
  cloudEnvironmentStatusSchema,
  cloudEnvironmentWakePath,
  cloudUsageSummarySchema,
  type BotPresenceSnapshotResponse,
  type BotReadSnapshotResponse,
  type CloudEnvironmentStatus,
  type CloudUsageSummary,
} from "./contract.ts";

export interface CloudClientOptions {
  serviceOrigin: string;
  bearerToken: string;
  fetch?: typeof globalThis.fetch;
}

function resolveFetch(custom?: typeof globalThis.fetch): typeof globalThis.fetch {
  return custom ?? globalThis.fetch;
}

/** Fetches the signed-in account's monthly cloud usage summary and Cloud environments list. */
export async function fetchCloudUsage(options: CloudClientOptions): Promise<CloudUsageSummary> {
  const response = await resolveFetch(options.fetch)(
    new URL(CLOUD_USAGE_PATH, options.serviceOrigin),
    {
      headers: { Authorization: `Bearer ${options.bearerToken}` },
    },
  );
  if (!response.ok) {
    throw new Error(`Failed to fetch cloud usage (${response.status}).`);
  }
  return cloudUsageSummarySchema.parse(await response.json());
}

/** Provisions a Cloud environment under the signed-in account. */
export async function createCloudEnvironment(
  options: CloudClientOptions,
  input: { environmentId: string; name: string; publicKey?: string },
): Promise<CloudEnvironmentStatus> {
  const response = await resolveFetch(options.fetch)(
    new URL(CLOUD_ENVIRONMENTS_PATH, options.serviceOrigin),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.bearerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    },
  );
  if (!response.ok) {
    throw new Error(`Failed to provision cloud environment (${response.status}).`);
  }
  return cloudEnvironmentStatusSchema.parse(await response.json());
}

/** Requests wake-up for a Hibernated Cloud environment (returns 402 if monthly quota is exhausted). */
export async function wakeCloudEnvironment(
  options: CloudClientOptions,
  environmentId: string,
  reason?: string,
): Promise<
  { ok: true; status: CloudEnvironmentStatus } | { ok: false; reason: "quota_exhausted" }
> {
  const response = await resolveFetch(options.fetch)(
    new URL(cloudEnvironmentWakePath(environmentId), options.serviceOrigin),
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.bearerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
  if (response.status === 402) {
    return { ok: false, reason: "quota_exhausted" };
  }
  if (!response.ok) {
    throw new Error(`Failed to wake cloud environment (${response.status}).`);
  }
  return { ok: true, status: cloudEnvironmentStatusSchema.parse(await response.json()) };
}

/** Fetches the encrypted `BotPresenceSnapshot` (with live `queuedCount`) without waking the container. */
export async function fetchBotPresenceSnapshot(
  options: CloudClientOptions,
  environmentId: string,
): Promise<BotPresenceSnapshotResponse | null> {
  const response = await resolveFetch(options.fetch)(
    new URL(botPresenceSnapshotPath(environmentId), options.serviceOrigin),
    {
      headers: { Authorization: `Bearer ${options.bearerToken}` },
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Failed to fetch Bot presence snapshot (${response.status}).`);
  }
  return botPresenceSnapshotResponseSchema.parse(await response.json());
}

/** Fetches an encrypted Bot read snapshot from R2 without waking a Hibernated or quota-locked container. */
export async function fetchBotReadSnapshot(
  options: CloudClientOptions,
  environmentId: string,
  botId: string,
): Promise<BotReadSnapshotResponse | null> {
  const response = await resolveFetch(options.fetch)(
    new URL(botReadSnapshotPath(environmentId, botId), options.serviceOrigin),
    {
      headers: { Authorization: `Bearer ${options.bearerToken}` },
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Failed to fetch Bot read snapshot (${response.status}).`);
  }
  return botReadSnapshotResponseSchema.parse(await response.json());
}

/** Downloads the latest R2 `DirectoryBackup` export for migrating a Bot back to local, even when quota-locked. */
export async function downloadCloudMigrationExport(
  options: CloudClientOptions,
  environmentId: string,
): Promise<Uint8Array | null> {
  const response = await resolveFetch(options.fetch)(
    new URL(cloudEnvironmentMigrationExportPath(environmentId), options.serviceOrigin),
    {
      headers: { Authorization: `Bearer ${options.bearerToken}` },
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Failed to download cloud migration export (${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export * from "./contract.ts";
