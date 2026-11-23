import type { KeyFailure, ModelAccessMode } from "@sigla/agent-tooling";
import type { OwnerStatus, PushQuotaView, ResumeResult } from "@sigla/bot/server";
import { keyFailuresOf, type ModelCredential } from "@sigla/model-access/server";

import { readSearchPerDay } from "../platform/botConfig";
import type { OwnerKernel } from "./kernel/OwnerKernel";
import { credentialNoticeOf, recordPushOutcome } from "./pushes";

/** `GET /quota`：Bot 设置页与用量页的今日配额余量（UTC 日）。 */
export interface QuotaView {
  readonly day: string;
  readonly search: { readonly perDay: number; readonly used: number; readonly remaining: number };
  readonly push: Omit<PushQuotaView, "day">;
}

/** `GET /me` 回给客户端的所有者摘要。 */
export interface OwnerView {
  readonly status: OwnerStatus;
  /** 已停用 / 休眠：到这一刻硬删全部数据（SIGLA-1664）；活跃 = null。 */
  readonly purgeAt: string | null;
  /** 失效且被模型槽引用的 key，点名服务商和范围（ADR-0241 §2）；null = 托管模型，没有自带 key 在用。 */
  readonly keyFailures: readonly KeyFailure[] | null;
  /** 模型接入方式（ADR-0239 §1）：`hosted` 不需要凭证即可聊天。 */
  readonly modelAccess: ModelAccessMode;
}

/** `POST /owner/resume` 的结果：成功回所有者摘要；超上限回需关闭数。 */
export type ResumeOwnerResult =
  { readonly ok: true; readonly owner: OwnerView } | Extract<ResumeResult, { readonly ok: false }>;

/** 所有者级的读模型与通知：所有者摘要、今日配额、凭证失效通知。 */
export class OwnerAccount {
  private readonly k: OwnerKernel;

  constructor(k: OwnerKernel) {
    this.k = k;
  }

  view(): OwnerView {
    const { db, modelAccess } = this.k;
    const owner = db.owner.get();
    if (owner === null) throw new Error("owner row missing");
    return {
      status: owner.status,
      purgeAt: owner.purgeAt,
      keyFailures:
        modelAccess.mode() === "hosted"
          ? null
          : keyFailuresOf({
              credentials: db.modelCredential.list(),
              slots: db.modelSlots.get(),
              routines: db.routines.list(),
            }),
      modelAccess: modelAccess.mode(),
    };
  }

  async quota(): Promise<QuotaView> {
    const [push, searchPerDay] = await Promise.all([
      this.k.pushes.quotaView(),
      readSearchPerDay(this.k.env.BOT_CONFIG),
    ]);
    const searchUsed = Math.min(this.k.db.quota.get(push.day, "search"), searchPerDay);
    return {
      day: push.day,
      search: { perDay: searchPerDay, used: searchUsed, remaining: searchPerDay - searchUsed },
      push: { perDay: push.perDay, used: push.used, remaining: push.remaining },
    };
  }

  /** 凭证状态切换（中间件里同步回调）：失效类投一条所有者级系统通知，投递挂到 DO 的事件循环上。 */
  credentialStatusChanged(credential: ModelCredential): void {
    const { k } = this;
    const { status, statusChangedAt } = credential;
    // 只记状态与 user_id：provider 错误体 / key 永不进日志（SIGLA-1646）。
    console.warn(
      JSON.stringify({ event: "credential_status_changed", status, user_id: k.ownerId() }),
    );
    // 切回托管时凭证留着，它失效不影响任何东西，不打扰
    const template =
      k.modelAccess.mode() === "hosted"
        ? null
        : credentialNoticeOf(credential, k.db.modelSlots.get());
    if (template === null) return;
    void k.pushes
      .credentialNotice(template, statusChangedAt)
      .catch(() => "failed" as const)
      .then((outcome) => recordPushOutcome(k.metrics, outcome, template.key, k.ownerId()));
  }
}
