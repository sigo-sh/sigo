import { RpcTarget } from "cloudflare:workers";

import {
  toBotView,
  type BotView,
  type CreateBotRequest,
  type UpdateBotRequest,
} from "@sigla/bot/server";
import type { SkillAutoDisabled } from "@sigla/skills/server";

import type { OwnerIdentity, OwnerKernel } from "../kernel/OwnerKernel";
import type { FromTemplateRequest, TemplateInstantiationResult } from "../templateInstantiation";

/** Bot 名册（核心 Bot + 模板实例化）。 */
export class BotsFacade extends RpcTarget {
  readonly #k: OwnerKernel;

  constructor(k: OwnerKernel) {
    super();
    this.#k = k;
  }

  /** `GET /bots`：按创建先后。 */
  listBots(identity: OwnerIdentity): BotView[] {
    this.#k.ensureOwner(identity);
    return this.#k.db.bots.list().map(toBotView);
  }

  /** `POST /bots`：自建 bot。 */
  createBot(identity: OwnerIdentity, input: CreateBotRequest): BotView {
    this.#k.ensureOwner(identity);
    return this.#k.bots.create(input);
  }

  /** `POST /bots/from-template`：模板实例化（Bot + 预置 Routine，之后与模板脱钩）。 */
  createBotFromTemplate(
    identity: OwnerIdentity,
    request: FromTemplateRequest,
  ): Promise<TemplateInstantiationResult> {
    this.#k.ensureOwner(identity);
    return this.#k.bots.createFromTemplate(request);
  }

  /** `PATCH /bots/:botId`：null = 不是本所有者的 bot。 */
  updateBot(identity: OwnerIdentity, botId: string, patch: UpdateBotRequest): BotView | null {
    this.#k.ensureOwner(identity);
    return this.#k.bots.update(botId, patch);
  }

  /** `DELETE /bots/:botId`：回因可见范围变空被自动停用的 skill；bot 不存在 → null。 */
  deleteBot(identity: OwnerIdentity, botId: string): Promise<SkillAutoDisabled[] | null> {
    this.#k.ensureOwner(identity);
    return this.#k.bots.delete(botId);
  }
}
