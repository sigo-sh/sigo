import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { proofSchema } from "@sigo/access/contract";
import {
  BOT_API_PATHS,
  botCoreMigrationDataSchema,
  exportBotMigrationRequestSchema,
  importBotMigrationRequestSchema,
  type ExportBotMigrationResponse,
  type ImportBotMigrationResponse,
} from "@sigo/bots/contract";
import {
  botMigrationBundleAad,
  decryptE2eJson,
  encryptE2eJson,
  generateSnapshotKey,
  sha256Hex,
} from "@sigo/cloud-environments/contract";
import {
  connectionGrantLevelSchema,
  connectorKindSchema,
  type BotMigrationGrantRecord,
} from "@sigo/connectors/contract";
import { botRoutinesMigrationBundleSchema } from "@sigo/routines/contract";
import { skillBundleSchema } from "@sigo/skills/contract";
import type { SkillsMigrationBundle } from "@sigo/skills/server";
import { z } from "zod";

import type {
  ApiOptions,
  ApiRoute,
  DeviceContext,
  DeviceHandler,
  OwnerHandler,
} from "./api-context.ts";
import { readJson, reject, send } from "./http-io.ts";

const botMigrationGrantRecordSchema: z.ZodType<BotMigrationGrantRecord> = z.object({
  connectionId: z.string().min(1),
  connectorId: z.string().min(1),
  kind: connectorKindSchema,
  externalAccountId: z.string(),
  externalAccountLabel: z.string(),
  level: connectionGrantLevelSchema,
  ownWriteAuto: z.boolean(),
});

const skillsMigrationBundleSchema: z.ZodType<SkillsMigrationBundle> = z.object({
  formatVersion: z.literal(1),
  bundles: z.array(skillBundleSchema),
  bindings: z.array(
    z.object({
      skillRef: z.string().min(1).max(128),
      enabled: z.boolean(),
    }),
  ),
});

const botMigrationBundleSchema = z.object({
  version: z.literal(1),
  sourceEnvironmentId: z.string().min(1).max(128),
  sourceEnvironmentName: z.string().min(1).max(128),
  exportedAt: z.number().int().nonnegative(),
  core: botCoreMigrationDataSchema,
  skills: skillsMigrationBundleSchema,
  routines: botRoutinesMigrationBundleSchema,
  connectorGrants: z.array(botMigrationGrantRecordSchema),
});

type BotMigrationBundle = z.infer<typeof botMigrationBundleSchema>;

type BotMigrationAction = (
  request: IncomingMessage,
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
) => Promise<void>;

const MAX_BOT_MIGRATION_BODY_BYTES = 16 * 1024 * 1024;

function botMigrationRoute(action: BotMigrationAction, maxBodyBytes?: number): ApiRoute {
  const owner: OwnerHandler = async ({ request, response, options }) => {
    const body = await readJson(request, maxBodyBytes);
    return action(request, response, options, body);
  };

  const device: DeviceHandler = async (context: DeviceContext) => {
    const { request, response, options, session } = context;
    if (!session || !options.access.hasSession(session)) {
      return reject(response, 401, "session_required");
    }
    const body = await readJson(request, maxBodyBytes);
    const proof = proofSchema.safeParse(body);
    if (!proof.success) return reject(response, 400, "invalid_request");
    if (!options.access.authorizeSession("bots", session, proof.data)) {
      return reject(response, 403, "invalid_proof");
    }
    return action(request, response, options, body);
  };

  return { owner, device, ...(maxBodyBytes !== undefined && { maxBodyBytes }) };
}

async function handleGetSnapshotKey(response: ServerResponse, options: ApiOptions): Promise<void> {
  return send(response, 200, {
    environmentId: options.environmentId,
    keyId: options.botSnapshots.key.keyId,
    keyBase64Url: options.botSnapshots.key.keyBase64Url,
  });
}

async function handlePublishSnapshots(
  response: ServerResponse,
  options: ApiOptions,
): Promise<void> {
  const result = await options.botSnapshots.publishAllNow();
  return send(response, 200, result);
}

async function handleExportMigration(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = exportBotMigrationRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");

  const { botId, targetEnvironmentId } = parsed.data;
  const activeTaskMode = parsed.data.activeTaskMode ?? "wait";
  const detail = options.bots.getBot(botId);
  if (!detail) return reject(response, 404, "bot_not_found");

  const allTasks = options.bots.listTasks(botId);
  const pendingAcceptanceCount = allTasks.filter((t) => t.status === "needs_you").length;
  let activeTasks = options.bots.listActiveRunningTasks(botId);

  if (parsed.data.checkOnly) {
    if (activeTasks.length > 0 || options.bots.isBotBusy(botId)) {
      const reply: ExportBotMigrationResponse = {
        status: "active_tasks_running",
        activeTasks,
        pendingAcceptanceCount,
      };
      return send(response, 200, reply);
    }
  }

  let interruptedTaskIds: readonly string[] = [];
  let pendingAcceptancePreservedCount = pendingAcceptanceCount;

  if (activeTasks.length > 0 || options.bots.isBotBusy(botId)) {
    if (activeTaskMode === "wait") {
      await options.bots.waitForTurnIdle(botId);
      activeTasks = options.bots.listActiveRunningTasks(botId);
      if (activeTasks.length > 0) {
        const reply: ExportBotMigrationResponse = {
          status: "active_tasks_running",
          activeTasks,
          pendingAcceptanceCount,
        };
        return send(response, 200, reply);
      }
    } else {
      const interrupted = await options.bots.interruptActiveTasksForMigration(botId);
      interruptedTaskIds = interrupted.interruptedTaskIds;
      pendingAcceptancePreservedCount = interrupted.preservedPendingAcceptanceCount;
    }
  }

  const core = options.bots.exportBotCoreData(botId);
  if (!core) return reject(response, 404, "bot_not_found");

  const skillsBundle = options.skills.exportMigrationBundle(botId);
  const routinesBundle = options.routines.exportBotRoutines(botId);
  const connectorGrants = options.connectors.exportBotGrants(botId);

  const bundle: BotMigrationBundle = {
    version: 1,
    sourceEnvironmentId: options.environmentId,
    sourceEnvironmentName: options.bots.environmentName || "This computer",
    exportedAt: Date.now(),
    core,
    skills: skillsBundle,
    routines: routinesBundle,
    connectorGrants,
  };

  const migrationId = parsed.data.migrationId ?? randomUUID();
  const keyBase64Url = parsed.data.encryptionKeyBase64Url ?? generateSnapshotKey().keyBase64Url;
  const ciphertext = await encryptE2eJson({
    keyBase64Url,
    aad: botMigrationBundleAad(migrationId, options.environmentId, targetEnvironmentId, botId),
    payload: bundle,
  });
  const contentHash = await sha256Hex(ciphertext);

  const reply: ExportBotMigrationResponse = {
    status: "ready",
    migrationId,
    botId,
    sourceEnvironmentId: options.environmentId,
    sourceEnvironmentName: bundle.sourceEnvironmentName,
    ciphertext,
    contentHash,
    keyBase64Url,
    interruptedTaskIds,
    pendingAcceptancePreservedCount,
  };
  return send(response, 200, reply);
}

async function handleImportMigration(
  response: ServerResponse,
  options: ApiOptions,
  body: unknown,
): Promise<void> {
  const parsed = importBotMigrationRequestSchema.safeParse(body);
  if (!parsed.success) return reject(response, 400, "invalid_request");

  const {
    migrationId,
    botId,
    sourceEnvironmentId,
    targetRuntime,
    ciphertext,
    contentHash,
    keyBase64Url,
  } = parsed.data;

  const computedHash = await sha256Hex(ciphertext);
  if (computedHash !== contentHash) {
    return reject(response, 400, "hash_mismatch");
  }

  let decrypted: unknown;
  try {
    decrypted = await decryptE2eJson({
      keyBase64Url,
      aad: botMigrationBundleAad(migrationId, sourceEnvironmentId, options.environmentId, botId),
      ciphertext,
    });
  } catch {
    return reject(response, 400, "decryption_failed");
  }

  const bundleParsed = botMigrationBundleSchema.safeParse(decrypted);
  if (!bundleParsed.success) {
    return reject(response, 400, "invalid_bundle");
  }
  const bundle = bundleParsed.data;
  if (bundle.core.bot.id !== botId) {
    return reject(response, 400, "invalid_bundle");
  }

  const importedBot = options.bots.importBotCoreData(bundle.core, {
    runtime: targetRuntime,
    sourceEnvironmentName: bundle.sourceEnvironmentName,
  });
  const importedSkills = options.skills.importMigrationBundle(bundle.skills, botId);
  const importedRoutines = await options.routines.importBotRoutines(bundle.routines, {
    targetBotId: botId,
  });
  await options.bots.finalizeImportedBot(botId);
  options.botSnapshots.schedulePublish();

  const reply: ImportBotMigrationResponse = {
    bot: importedBot,
    webhookRoutesToRepoint: importedRoutines.webhookRoutesToRepoint,
    importedSkillsCount: importedSkills.importedCount,
    importedRoutinesCount: importedRoutines.importedCount,
    importedTasksCount: bundle.core.tasks.length,
  };
  return send(response, 200, reply);
}

/** Companion routes for E2E snapshot keys, snapshot publishing, and Local <-> Cloud Bot migration (SIGO-379). */
export const BOT_MIGRATION_AND_SNAPSHOT_ROUTES: Readonly<Record<string, ApiRoute>> = {
  [BOT_API_PATHS.snapshotKey]: botMigrationRoute((_req, res, options) =>
    handleGetSnapshotKey(res, options),
  ),
  [BOT_API_PATHS.publishSnapshots]: botMigrationRoute((_req, res, options) =>
    handlePublishSnapshots(res, options),
  ),
  [BOT_API_PATHS.exportMigration]: botMigrationRoute((_req, res, options, body) =>
    handleExportMigration(res, options, body),
  ),
  [BOT_API_PATHS.importMigration]: botMigrationRoute(
    (_req, res, options, body) => handleImportMigration(res, options, body),
    MAX_BOT_MIGRATION_BODY_BYTES,
  ),
};
