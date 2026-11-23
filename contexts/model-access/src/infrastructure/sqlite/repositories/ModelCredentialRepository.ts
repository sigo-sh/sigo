import { z } from "zod";

import type {
  CredentialStatus,
  ModelProvider,
  ModelSlot,
  PresetProvider,
  ProviderRegion,
} from "@sigla/agent-tooling";
import { fromBlob, isoTime, toBlob } from "@sigla/do-sqlite";
import type { SealedApiKey } from "@sigla/shared-kernel/server";

import type { ModelCredential } from "../../../domain/entities/modelCredential";
import type { CustomEndpoint } from "../../../domain/value-objects/model/customEndpoint";
import type { RepositoryContext } from "./context";

type CredentialRow = {
  id: string;
  provider: ModelProvider;
  region: ProviderRegion | null;
  key_last4: string;
  kek_version: number;
  status: CredentialStatus;
  status_changed_at: string;
  created_at: string;
  updated_at: string;
  endpoint_name: string | null;
  endpoint_base_url: string | null;
  endpoint_models_json: string | null;
};

const EndpointModelsSchema = z.array(z.string()).min(1);

type SealedRow = {
  key_ciphertext: ArrayBuffer;
  key_nonce: ArrayBuffer;
  dek_wrapped: ArrayBuffer;
  kek_version: number;
};

/** 预设服务商带区域；自定义端点带端点（区域恒 null）。 */
export type AddModelCredentialInput = {
  readonly sealedKey: SealedApiKey;
  readonly keyLast4: string;
} & (
  | {
      readonly provider: PresetProvider;
      readonly region: ProviderRegion | null;
      readonly endpoint?: undefined;
    }
  | { readonly provider: "custom"; readonly endpoint: CustomEndpoint; readonly region?: undefined }
);

const COLUMNS =
  "id, provider, region, key_last4, kek_version, status, status_changed_at, created_at, updated_at, endpoint_name, endpoint_base_url, endpoint_models_json";

/**
 * `model_credentials`（SIGLA-1986）：每行一份凭证、一把独立 DEK。只收密文：明文 key 的加解密在 `crypto/credentialEnvelope`
 *（ADR-0188），本仓储既不接收也不返回明文。删除 = 删行，这份凭证的 DEK 随之销毁。
 */
export class ModelCredentialRepository {
  private readonly ctx: RepositoryContext;

  constructor(ctx: RepositoryContext) {
    this.ctx = ctx;
  }

  /** 按添加顺序（换 key 不改顺序）。 */
  list(): ModelCredential[] {
    return this.ctx.storage.sql
      .exec<CredentialRow>(`SELECT ${COLUMNS} FROM model_credentials ORDER BY rowid`)
      .toArray()
      .map(toCredential);
  }

  get(id: string): ModelCredential | null {
    const [row] = this.ctx.storage.sql
      .exec<CredentialRow>(`SELECT ${COLUMNS} FROM model_credentials WHERE id = ?`, id)
      .toArray();
    return row ? toCredential(row) : null;
  }

  /** 预设服务商的那一份（每家至多一份）；自定义端点可有多份，不用它查。 */
  getByProvider(provider: PresetProvider): ModelCredential | null {
    const [row] = this.ctx.storage.sql
      .exec<CredentialRow>(`SELECT ${COLUMNS} FROM model_credentials WHERE provider = ?`, provider)
      .toArray();
    return row ? toCredential(row) : null;
  }

  /** 这个模型槽引用的凭证；null = 还没接模型。 */
  forSlot(slot: ModelSlot): ModelCredential | null {
    const [row] = this.ctx.storage.sql
      .exec<CredentialRow>(
        `SELECT ${COLUMNS} FROM model_credentials
         WHERE id = (SELECT credential_id FROM model_slots WHERE slot = ?)`,
        slot,
      )
      .toArray();
    return row ? toCredential(row) : null;
  }

  /** 密文信封，只供 DO 内存里解密发请求那一刻使用。 */
  getSealedKey(id: string): SealedApiKey | null {
    const [row] = this.ctx.storage.sql
      .exec<SealedRow>(
        "SELECT key_ciphertext, key_nonce, dek_wrapped, kek_version FROM model_credentials WHERE id = ?",
        id,
      )
      .toArray();
    if (!row) return null;
    return {
      keyCiphertext: fromBlob(row.key_ciphertext),
      keyNonce: fromBlob(row.key_nonce),
      dekWrapped: fromBlob(row.dek_wrapped),
      kekVersion: row.kek_version,
    };
  }

  /** 新建一份（验活通过后才调），返回它的 id。 */
  add(input: AddModelCredentialInput): string {
    const id = this.ctx.newId();
    const at = isoTime(this.ctx.now());
    const { sealedKey, endpoint } = input;
    this.ctx.storage.sql.exec(
      `INSERT INTO model_credentials (id, provider, region, key_ciphertext, key_nonce, dek_wrapped, kek_version, key_last4,
         status, status_changed_at, created_at, updated_at, endpoint_name, endpoint_base_url, endpoint_models_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?, ?, ?, ?, ?)`,
      id,
      input.provider,
      input.region ?? null,
      toBlob(sealedKey.keyCiphertext),
      toBlob(sealedKey.keyNonce),
      toBlob(sealedKey.dekWrapped),
      sealedKey.kekVersion,
      input.keyLast4,
      at,
      at,
      at,
      endpoint?.name ?? null,
      endpoint?.baseUrl ?? null,
      endpoint === undefined ? null : JSON.stringify(endpoint.models),
    );
    return id;
  }

  /**
   * 换 key（验活通过后才调）：整把覆盖、新 DEK，状态回到 `ok`。`created_at` = 当前这把 key 的录入时间
   *（设置页「录入时间」与末 4 位同属一把 key，换 key 即重置）。新 key 可能属于另一个区，区域一起换。
   */
  rotate(
    id: string,
    input: {
      readonly sealedKey: SealedApiKey;
      readonly keyLast4: string;
      readonly region: ProviderRegion | null;
    },
  ): void {
    const at = isoTime(this.ctx.now());
    const { sealedKey } = input;
    this.ctx.storage.sql.exec(
      `UPDATE model_credentials SET key_ciphertext = ?, key_nonce = ?, dek_wrapped = ?, kek_version = ?, key_last4 = ?,
         region = ?, status = 'ok', status_changed_at = ?, created_at = ?, updated_at = ?
       WHERE id = ?`,
      toBlob(sealedKey.keyCiphertext),
      toBlob(sealedKey.keyNonce),
      toBlob(sealedKey.dekWrapped),
      sealedKey.kekVersion,
      input.keyLast4,
      input.region,
      at,
      at,
      at,
      id,
    );
  }

  /** KEK 轮换后的惰性重包：只换 DEK 包裹与 `kek_version`，key 密文、状态与时间都不动。 */
  replaceSealedKey(id: string, sealedKey: SealedApiKey): void {
    this.ctx.storage.sql.exec(
      "UPDATE model_credentials SET key_ciphertext = ?, key_nonce = ?, dek_wrapped = ?, kek_version = ? WHERE id = ?",
      toBlob(sealedKey.keyCiphertext),
      toBlob(sealedKey.keyNonce),
      toBlob(sealedKey.dekWrapped),
      sealedKey.kekVersion,
      id,
    );
  }

  /** 改凭证状态；返回是否真的变了（同值 / 没有这份凭证 → false，系统通知据此只在状态切换那一刻投一次）。 */
  setStatus(id: string, status: CredentialStatus): boolean {
    const at = isoTime(this.ctx.now());
    return (
      this.ctx.storage.sql
        .exec(
          "UPDATE model_credentials SET status = ?, status_changed_at = ?, updated_at = ? WHERE id = ? AND status <> ? RETURNING id",
          status,
          at,
          at,
          id,
          status,
        )
        .toArray().length > 0
    );
  }

  delete(id: string): void {
    this.ctx.storage.sql.exec("DELETE FROM model_credentials WHERE id = ?", id);
  }
}

function toCredential(row: CredentialRow): ModelCredential {
  const base = {
    id: row.id,
    keyLast4: row.key_last4,
    kekVersion: row.kek_version,
    status: row.status,
    statusChangedAt: row.status_changed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (row.provider !== "custom") {
    return { ...base, provider: row.provider, region: row.region, endpoint: null };
  }
  // 三列与 provider 同生同灭由 CHECK 守（schema v26）
  return {
    ...base,
    provider: "custom",
    region: null,
    endpoint: {
      name: row.endpoint_name ?? "",
      baseUrl: row.endpoint_base_url ?? "",
      models: EndpointModelsSchema.parse(JSON.parse(row.endpoint_models_json ?? "null")),
    },
  };
}
