import type { IncomingMessage, ServerResponse } from "node:http";

import { proofSchema } from "@sigo/access/contract";
import {
  BOT_API_PATHS,
  getProofDiffRequestSchema,
  isLoopbackPreviewUrl,
  listDeliveryProofsRequestSchema,
  openLivePreviewRequestSchema,
  submitDeliveryProofRequestSchema,
} from "@sigo/bots/contract";
import { BotServiceError } from "@sigo/bots/server";

import type {
  ApiOptions,
  ApiRoute,
  DeviceContext,
  DeviceHandler,
  OwnerHandler,
} from "./api-context.ts";
import { readJson, reject, send } from "./http-io.ts";

function handleDeliveryError(response: ServerResponse, error: unknown): void {
  if (error instanceof BotServiceError) {
    if (error.code === "bot_not_found") return reject(response, 404, error.code);
    return reject(response, 400, error.code);
  }
  if (error instanceof Error && error.message.includes("not found")) {
    return reject(response, 404, "not_found");
  }
  throw error;
}

async function handleSubmitDelivery(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = submitDeliveryProofRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  try {
    const submitted = options.bots.submitDeliveryProof(parsed.data);
    return send(response, 200, submitted);
  } catch (error) {
    return handleDeliveryError(response, error);
  }
}

async function handleListProofs(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = listDeliveryProofsRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  if (!options.bots.getBot(parsed.data.botId)) return reject(response, 404, "bot_not_found");
  return send(response, 200, {
    proofs: options.bots.listDeliveryProofs(parsed.data.botId, parsed.data.taskId),
  });
}

async function handleGetProofDiff(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = getProofDiffRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");
  const proof = options.bots.getDeliveryProof(parsed.data.proofId);
  if (!proof || proof.botId !== parsed.data.botId) {
    return reject(response, 404, "proof_not_found");
  }
  const files = parsed.data.filePath
    ? proof.files.filter((file) => file.path === parsed.data.filePath)
    : proof.files;
  return send(response, 200, {
    proofId: proof.id,
    taskNumber: proof.taskNumber,
    title: proof.title,
    additions: proof.additions,
    deletions: proof.deletions,
    totalFiles: proof.totalFiles,
    files,
  });
}

async function handleOpenOrWakePreview(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
  actorId: string,
  forceWake: boolean,
): Promise<void> {
  const parsed = openLivePreviewRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");

  let proof = options.bots.getDeliveryProof(parsed.data.proofId);
  if (!proof || proof.botId !== parsed.data.botId) {
    return send(response, 200, { ok: false, reason: "not_found" });
  }

  const shouldWake = forceWake || parsed.data.wake === true;
  if (proof.preview.state === "unavailable") {
    return send(response, 200, {
      ok: false,
      reason: "not_previewable",
      ...(proof.preview.note !== undefined && { note: proof.preview.note }),
    });
  }

  if (proof.preview.state === "asleep") {
    if (!shouldWake) {
      return send(response, 200, {
        ok: false,
        reason: "asleep",
        ...(proof.preview.note !== undefined && { note: proof.preview.note }),
      });
    }
    const woken = await options.livePreview.wake({
      botId: proof.botId,
      proofId: proof.id,
    });
    if (!woken) {
      return send(response, 200, {
        ok: false,
        reason: "wake_failed",
        note: "Environment could not be woken right now. Try again shortly.",
      });
    }
    const updated = options.bots.updateProofPreviewState(proof.botId, proof.id, {
      state: "ready",
      note: "End-to-end encrypted, opens only on your trusted devices",
    });
    if (updated) {
      proof = updated.proof;
    }
  }

  const targetUrl = proof.preview.targetUrl;
  if (!targetUrl || !isLoopbackPreviewUrl(targetUrl)) {
    return send(response, 200, {
      ok: false,
      reason: "invalid_target",
      note: "Preview target must be a local environment service.",
    });
  }

  const title = proof.preview.title ?? `Live preview · #${proof.taskNumber}`;
  const grant = options.livePreview.issueGrant({
    proofId: proof.id,
    botId: proof.botId,
    title,
    targetUrl,
    actorId,
  });
  if (!grant) {
    return send(response, 200, {
      ok: false,
      reason: "invalid_target",
      note: "Preview target must be a local environment service.",
    });
  }

  return send(response, 200, {
    ok: true,
    proofId: proof.id,
    title,
    state: "ready",
    grantToken: grant.grantToken,
    redeemPath: grant.redeemPath,
    expiresAt: grant.expiresAt,
  });
}

type DeliveryAction = (
  request: IncomingMessage,
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
  actorId: string,
) => Promise<void>;

function deliveryRoute(action: DeliveryAction): ApiRoute {
  const owner: OwnerHandler = async ({ request, response, options, caller }) => {
    const body = await readJson(request);
    return action(request, response, options, body, `owner:${caller.session}`);
  };

  const device: DeviceHandler = async (context: DeviceContext) => {
    const { request, response, options, session } = context;
    if (!session || !options.access.hasSession(session)) {
      return reject(response, 401, "session_required");
    }
    const body = await readJson(request);
    const proof = proofSchema.safeParse(body);
    if (!proof.success) return reject(response, 400, "invalid_request");
    if (!options.access.authorizeSession("bots", session, proof.data)) {
      return reject(response, 403, "invalid_proof");
    }
    const deviceLabel = options.access.sessionDeviceName(session) ?? "trusted-device";
    return action(request, response, options, body, `device:${deviceLabel}`);
  };

  return { owner, device };
}

/** Dedicated Companion routes for Delivery evidence (`Proof`), read-only diffs, and authenticated Live Previews (SIGO-373). */
export const BOT_DELIVERY_ROUTES: Readonly<Record<string, ApiRoute>> = {
  [BOT_API_PATHS.submitDelivery]: deliveryRoute((_req, res, options, body) =>
    handleSubmitDelivery(res, options, body),
  ),
  [BOT_API_PATHS.listProofs]: deliveryRoute((_req, res, options, body) =>
    handleListProofs(res, options, body),
  ),
  [BOT_API_PATHS.getProofDiff]: deliveryRoute((_req, res, options, body) =>
    handleGetProofDiff(res, options, body),
  ),
  [BOT_API_PATHS.openPreview]: deliveryRoute((_req, res, options, body, actorId) =>
    handleOpenOrWakePreview(res, options, body, actorId, false),
  ),
  [BOT_API_PATHS.wakePreview]: deliveryRoute((_req, res, options, body, actorId) =>
    handleOpenOrWakePreview(res, options, body, actorId, true),
  ),
};
