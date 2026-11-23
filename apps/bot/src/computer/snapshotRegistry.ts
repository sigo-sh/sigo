/**
 * 删旧 snapshot 的镜像仓库 tag（ADR-0254 §4「只留最新一份」，SIGLA-2199）。`ctx.container` 没有 snapshot 的 list / delete API，
 * snapshot 以两个 tag（`rootfs-snapshot-*` / `rootfs-set-*`，指向同一 manifest）存在容器应用的镜像仓库里，tag 名与 snapshot id
 * 无关，只有 manifest 注解 `io.cloudflare.cloudchamber.snapshot_id` 记着对应关系（SIGLA-2158 FINDINGS §3 / §6）。所以：
 * CF API token 换 5 分钟 registry 凭据 → 列仓库 tag → 读 snapshot tag 的 manifest 找到 id 匹配的 digest → 删指向它的全部 tag。
 *
 * 仓库所有所有者共用（`<容器应用名>-<镜像键>`），列 tag 是 O(所有者数)：规模化前要换成「保存时就记下 tag」（待 CF 给 API）。
 * 凭据：Worker secret `COMPUTER_REGISTRY_TOKEN` = `<accountId>:<apiToken>`（token 需 Containers 写权限）。没配 = 不删、只留痕，
 * snapshot 在 30 天 TTL 后由平台自己过期。照 wrangler `containers images delete` 的实现（registry v2 + Basic `v1:<password>`）。
 */

const REGISTRY = "registry.cloudflare.com";
const API = "https://api.cloudflare.com/client/v4";
const SNAPSHOT_TAG = /^rootfs-(snapshot|set)-/;
const SNAPSHOT_ID_ANNOTATION = "io.cloudflare.cloudchamber.snapshot_id";
const MANIFEST_ACCEPT =
  "application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json";
const REQUEST_TIMEOUT_MS = 10_000;

export interface SnapshotRegistryConfig {
  /** `<accountId>:<apiToken>`。 */
  readonly token: string;
  /** 容器应用的镜像仓库名（`sigla-bot-testnet-botcomputer-base`）。 */
  readonly repository: string;
}

export class SnapshotRegistry {
  private readonly accountId: string;
  private readonly apiToken: string;
  private readonly repository: string;

  constructor(config: SnapshotRegistryConfig) {
    const separator = config.token.indexOf(":");
    if (separator <= 0) throw new Error("COMPUTER_REGISTRY_TOKEN must be <accountId>:<apiToken>");
    this.accountId = config.token.slice(0, separator);
    this.apiToken = config.token.slice(separator + 1);
    this.repository = config.repository;
  }

  /** 删 `snapshotId` 的全部 tag；找不到算成功（已删 / 已过期）。 */
  async deleteSnapshot(snapshotId: string): Promise<void> {
    const auth = await this.credentials();
    const tags = (await this.tags(auth)).filter((tag) => SNAPSHOT_TAG.test(tag));
    const digests = new Map<string, string[]>();
    let target: string | null = null;
    for (const tag of tags) {
      const manifest = await this.fetch(this.manifestUrl(tag), auth, { method: "GET" });
      if (manifest.status === 404) {
        await manifest.body?.cancel();
        continue;
      }
      const digest = manifest.headers.get("Docker-Content-Digest");
      const body: { annotations?: Record<string, string> } = await manifest.json();
      if (digest === null) continue;
      digests.set(digest, [...(digests.get(digest) ?? []), tag]);
      if (body.annotations?.[SNAPSHOT_ID_ANNOTATION] === snapshotId) target = digest;
    }
    if (target === null) return;
    for (const tag of digests.get(target) ?? []) {
      const deleted = await this.fetch(this.manifestUrl(tag), auth, { method: "DELETE" });
      if (deleted.status !== 404) await deleted.body?.cancel();
    }
  }

  private manifestUrl(tag: string): string {
    return `https://${REGISTRY}/v2/${this.accountId}/${this.repository}/manifests/${tag}`;
  }

  private async credentials(): Promise<string> {
    const response = await fetch(
      `${API}/accounts/${this.accountId}/containers/registries/${REGISTRY}/credentials`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${this.apiToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ expiration_minutes: 5, permissions: ["pull", "push"] }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) throw new Error(`registry credentials: ${String(response.status)}`);
    const body: { result?: { password?: string } } = await response.json();
    const password = body.result?.password;
    if (password === undefined) throw new Error("registry credentials: no password");
    return `Basic ${btoa(`v1:${password}`)}`;
  }

  private async tags(auth: string): Promise<string[]> {
    const tags: string[] = [];
    let url: string | null =
      `https://${REGISTRY}/v2/${this.accountId}/${this.repository}/tags/list?n=1000`;
    while (url !== null) {
      const response = await this.fetch(url, auth, { method: "GET" });
      if (response.status === 404) {
        await response.body?.cancel();
        return tags;
      }
      const body: { tags?: string[] | null } = await response.json();
      tags.push(...(body.tags ?? []));
      const next = /<([^>]+)>;\s*rel="?next"?/.exec(response.headers.get("Link") ?? "")?.[1];
      url = next === undefined ? null : new URL(next, url).href;
    }
    return tags;
  }

  /** 非 2xx（404 除外）即抛。 */
  private async fetch(url: string, auth: string, init: { method: string }): Promise<Response> {
    const response = await fetch(url, {
      method: init.method,
      headers: { Authorization: auth, Accept: MANIFEST_ACCEPT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok && response.status !== 404) {
      await response.body?.cancel();
      throw new Error(`registry ${init.method}: ${String(response.status)}`);
    }
    return response;
  }
}
