import { RpcTarget } from "cloudflare:workers";

import type { ModelAccessSwitchResult, ModelAccessView } from "@sigla/bot/server";
import type {
  AddCredentialInput,
  AddCustomEndpointInput,
  CredentialRemoveResult,
  CredentialView,
  CredentialWriteResult,
  DiscoverModelsInput,
  DiscoverModelsResult,
  ModelSlots,
  ModelSlotsWriteResult,
  RemoveCredentialInput,
  RotateCredentialInput,
  SetModelAccessInput,
  SetModelSlotsInput,
} from "@sigla/model-access/server";

import { readCustomEndpointsEnabled } from "../../platform/botConfig";
import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";

/** 模型接入（model-access，SIG-141）：接入方式、BYOK 凭证、自定义端点、模型槽。 */
export class ModelAccessFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** `GET /model-access`：模型接入方式 + 平台额度的已用比例 / 重置时刻（不含美元数与模型，ADR-0239 §3）。 */
  modelAccessView(identity: OwnerIdentity): Promise<ModelAccessView> {
    this.#k.ensureOwner(identity);
    return this.#k.allowance.view();
  }

  /** `PUT /model-access`：所有者显式切换方式，凭证不动（SIGLA-1948）；没有凭证切不到 `byok`。 */
  async selectModelAccess(
    identity: OwnerIdentity,
    input: SetModelAccessInput,
  ): Promise<ModelAccessSwitchResult> {
    this.#k.ensureOwner(identity);
    const result = this.#k.modelAccess.select(input.mode);
    return result.ok ? { ok: true, view: await this.#k.allowance.view() } : result;
  }

  /** `GET /credentials`：可回读面 + 有余额接口的现查余额。 */
  listCredentials(identity: OwnerIdentity): Promise<CredentialView[]> {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.list(identity.userId, { withBalance: true });
  }

  /** `POST /credentials`：验活通过才加密落库；第一份切到 `byok` 并填两个槽（ADR-0241）。 */
  addCredential(
    identity: OwnerIdentity,
    input: AddCredentialInput,
  ): Promise<CredentialWriteResult> {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.add(identity.userId, input);
  }

  /** `GET /custom-endpoints`：自定义端点的开放开关（KV `features.customEndpoints`，缺省关）。 */
  customEndpointsEnabled(identity: OwnerIdentity): Promise<boolean> {
    this.#k.ensureOwner(identity);
    return readCustomEndpointsEnabled(this.#k.env.BOT_CONFIG);
  }

  /** `POST /custom-endpoints`：每个模型都过带 tool 的验活才落库；端点可以有多个（SIGLA-1996）。 */
  addCustomEndpoint(
    identity: OwnerIdentity,
    input: AddCustomEndpointInput,
  ): Promise<CredentialWriteResult> {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.addCustomEndpoint(identity.userId, input);
  }

  /** `POST /custom-endpoints/models`：探测端点的 `/models`，失败给空列表。 */
  discoverEndpointModels(
    identity: OwnerIdentity,
    input: DiscoverModelsInput,
  ): Promise<DiscoverModelsResult> {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.discoverModels(input);
  }

  /** `PUT /credentials/:id`：换 key；null = 没有这份凭证。 */
  rotateCredential(
    identity: OwnerIdentity,
    id: string,
    input: RotateCredentialInput,
  ): Promise<CredentialWriteResult | null> {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.rotate(identity.userId, id, input);
  }

  /** `POST /credentials/:id/verify`：用已存 key 重新验活，结论写回这份凭证的状态。 */
  verifyCredential(identity: OwnerIdentity, id: string): Promise<CredentialWriteResult | null> {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.verify(identity.userId, id);
  }

  /** `DELETE /credentials/:id`：删行即销毁它的 DEK；删最后一份回到 `hosted`，被槽引用的要带替代。null = 没有这份凭证。 */
  removeCredential(
    identity: OwnerIdentity,
    id: string,
    input: RemoveCredentialInput,
  ): Promise<CredentialRemoveResult | null> {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.remove(identity.userId, id, input);
  }

  /** `GET /model-slots`：null = 还没接模型。 */
  modelSlots(identity: OwnerIdentity): ModelSlots | null {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.slots();
  }

  /** `PUT /model-slots`：验活通过才换槽；null = 引用了不存在的凭证。 */
  setModelSlots(
    identity: OwnerIdentity,
    input: SetModelSlotsInput,
  ): Promise<ModelSlotsWriteResult | null> {
    this.#k.ensureOwner(identity);
    return this.#k.credentials.setSlots(identity.userId, input);
  }
}
