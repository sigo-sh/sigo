import { Hono } from "hono";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  abandonDelegationEndpoint,
  delegationsEndpoint,
  issueDelegationEndpoint,
  revokeDelegationEndpoint,
  submitDelegationEndpoint,
} from "@sigla/trade-execution/contract";
import type {
  AbandonDelegationError,
  IssueDelegationError,
  SubmitDelegationError,
} from "@sigla/trade-execution/server";

import type { ExecutionEnv } from "../app";
import { HttpError } from "../http";
import { open, ownerOf, phoneOnly } from "./session";

/**
 * 委托授权（SIGLA-1827 / 1829 / 1830，ADR-0217，ADR-0188 §2.4）。签发与撤销三端都能发起（`requestAgentGrant`）：Web / 桌面
 * 把拿到的 attested 请求转成手机待签请求（ADR-0207）。提交 / 放弃只在手机会话（`manageAgentGrant`，ADR-0197 / 0201），
 * Web / 桌面回 403 `PHONE_REQUIRED`。查看三端都可以。
 *
 * 任何响应都不含委托 key / DEK / 签名器：只有实体字段（地址、期限、状态）与签发出去的 attested 请求。失败体恒 `{ error }`。
 */

const ISSUE_FAILURE: Readonly<Record<IssueDelegationError, 409>> = {
  request_in_flight: 409,
};

const ABANDON_FAILURE: Readonly<Record<AbandonDelegationError, 404 | 409>> = {
  request_not_found: 404,
  already_submitted: 409,
};

/**
 * 400 = 请求体本身坏了；404 / 409 / 410 = 请求不在、已提交、已过期；422 = 签名或 payload 与请求不符、或 venue 拒绝（码可操作：
 * 没入金去入金、地址被占用 ⇒ 体里带服务端已重签发的 `request`）；503 = venue 不可达（结果未知，客户端轮询 `GET /delegations`）。
 * 上一次顶替的旧地址还在注销：DO 把签名扣着、到点自己发，回 200 + submitted / revoking；HL 仍回 `User has pending agent
 * removal`（nonce 已没）⇒ 409 `PENDING_AGENT_REMOVAL` + `retryAt`（epoch ms），到点手机重签同一份请求。
 */
const SUBMIT_FAILURE: Readonly<Record<SubmitDelegationError, 400 | 404 | 409 | 410 | 422 | 503>> = {
  invalid_payload: 400,
  request_not_found: 404,
  already_submitted: 409,
  request_expired: 410,
  payload_mismatch: 422,
  nonce_out_of_window: 422,
  signer_mismatch: 422,
  agent_already_used: 422,
  pending_agent_removal: 409,
  account_not_funded: 422,
  agent_limit_reached: 422,
  rejected: 422,
  venue_unavailable: 503,
};

export const delegationRoutes = new Hono<ExecutionEnv>();

/** `{ delegations, pendingRequest }`（pendingRequest = 手机可断点续签的那一份）。 */
mountEndpoint(
  delegationRoutes,
  delegationsEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerOf(c);
    return stub.delegationsView(owner);
  },
  open,
);

/** 201 `{ request: { request, attestation, attester }, delegation }`。已有在用委托 ⇒ 续签（kind = rotate，换新 key），否则激活。 */
mountEndpoint(
  delegationRoutes,
  issueDelegationEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerOf(c);
    const result = await stub.issueDelegation(owner);
    if (!result.ok) throw new HttpError(ISSUE_FAILURE[result.error], result.error.toUpperCase());
    return { request: result.request, delegation: result.delegation };
  },
  open,
);

/** `{ action, nonce, signature }` → `{ delegation }`（active 或 submitted）。 */
mountEndpoint(
  delegationRoutes,
  submitDelegationEndpoint,
  async ({ requestId, ...signed }, c) => {
    const { owner, stub } = ownerOf(c);
    const result = await stub.submitDelegation(owner, requestId, signed);
    if (!result.ok)
      throw new HttpError(SUBMIT_FAILURE[result.error], result.error.toUpperCase(), {
        ...(result.delegation ? { delegation: result.delegation } : {}),
        ...(result.reissued ? { request: result.reissued } : {}),
        ...(result.retryAt === undefined ? {} : { retryAt: result.retryAt }),
      });
    return { delegation: result.delegation };
  },
  phoneOnly,
);

/**
 * `{ request }`：停用 bot 交易。委托 key 当场销毁（生效点）；`request` = 要手机签的链上顶替（丢弃地址），链上本无授权 / 顶替已在途
 * ⇒ null。
 */
mountEndpoint(
  delegationRoutes,
  revokeDelegationEndpoint,
  async (_input, c) => {
    const { owner, stub } = ownerOf(c);
    return stub.revokeDelegation(owner);
  },
  open,
);

/** `{ delegation }`：手机签名失败 / 取消，放弃这份未提交的请求。 */
mountEndpoint(
  delegationRoutes,
  abandonDelegationEndpoint,
  async ({ requestId }, c) => {
    const { owner, stub } = ownerOf(c);
    const result = await stub.abandonDelegation(owner, requestId);
    if (!result.ok) throw new HttpError(ABANDON_FAILURE[result.error], result.error.toUpperCase());
    return { delegation: result.delegation };
  },
  phoneOnly,
);
