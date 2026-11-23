import { createHash } from "node:crypto";
import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  pairingSchema,
  proofSchema,
  purposeSchema,
  revokeDeviceSchema,
} from "@herdbeat/access/contract";
import {
  isSessionPurpose,
  SESSION_LIFETIME_SECONDS,
  type Access,
} from "@herdbeat/access/server";
import {
  layoutEditSchema,
  layoutTargetSchema,
} from "@herdbeat/layout/contract";
import { editLayout, readLayout } from "@herdbeat/layout/server";
import type { CoreSessions } from "@herdbeat/environment/server";
import {
  takeControlSchema,
  terminalInputSchema,
  terminalReferenceSchema,
  type TerminalReference,
} from "@herdbeat/terminals/contract";
import {
  listTerminals,
  observeTerminal,
  type TerminalControl,
  TerminalUnavailable,
} from "@herdbeat/terminals/server";

const MAX_BODY_BYTES = 4096;

function send(response: ServerResponse, status: number, payload: object): void {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function reject(response: ServerResponse, status: number, error: string): void {
  send(response, status, { error });
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json")
    return undefined;
  let body = "";
  for await (const chunk of request
    .setEncoding("utf8")
    .iterator({ destroyOnReturn: false })) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      request.resume();
      return undefined;
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

export interface ApiOptions {
  access: Access;
  coreSessions: CoreSessions;
  terminalControl: TerminalControl;
  environmentId: string;
  origin: URL;
}

export async function handleApi(
  request: IncomingMessage,
  response: ServerResponse,
  options: ApiOptions,
): Promise<void> {
  const { access, coreSessions, terminalControl, environmentId, origin } =
    options;
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return reject(response, 405, "method_not_allowed");
  }
  if (request.headers.origin !== origin.origin)
    return reject(response, 403, "wrong_origin");

  const secure = origin.protocol === "https:";
  // Cookie 作用域不含端口。同一主机上的不同环境使用不同名称。
  const originId = createHash("sha256")
    .update(origin.origin)
    .digest("hex")
    .slice(0, 24);
  const prefix = secure ? "__Host-" : "";
  const cookieName = `${prefix}herdbeat_session_${originId}`;
  const session = (request.headers.cookie ?? "")
    .split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);

  function setSession(token: string, maxAge: number): void {
    const flags = secure ? "; Secure" : "";
    response.setHeader(
      "Set-Cookie",
      `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${flags}`,
    );
  }

  switch (request.url) {
    case "/api/challenge": {
      const body = await readJson(request);
      const purpose = purposeSchema.safeParse(
        typeof body === "object" && body && "purpose" in body
          ? body.purpose
          : undefined,
      );
      if (!purpose.success) return reject(response, 400, "invalid_request");
      const needsSession = isSessionPurpose(purpose.data);
      if (needsSession && (!session || !access.hasSession(session))) {
        return reject(response, 401, "session_required");
      }
      const challenge = access.issueChallenge(
        purpose.data,
        needsSession ? session : undefined,
      );
      if (!challenge) return reject(response, 429, "try_again");
      return send(response, 200, { challenge });
    }
    case "/api/pair": {
      const pairing = pairingSchema.safeParse(await readJson(request));
      if (!pairing.success) return reject(response, 400, "invalid_request");
      const token = access.pair(pairing.data.invitation, pairing.data);
      if (!token) return reject(response, 403, "invalid_invitation");
      if (session) access.disconnect(session);
      setSession(token, SESSION_LIFETIME_SECONDS);
      return send(response, 200, { paired: true });
    }
    case "/api/connect": {
      const proof = proofSchema.safeParse(await readJson(request));
      if (!proof.success) return reject(response, 400, "invalid_request");
      const token = access.connect(proof.data);
      if (!token) return reject(response, 401, "unpaired_device");
      if (session) access.disconnect(session);
      setSession(token, SESSION_LIFETIME_SECONDS);
      return send(response, 200, { connected: true });
    }
    case "/api/terminals": {
      if (!session || !access.hasSession(session))
        return reject(response, 401, "session_required");
      const proof = proofSchema.safeParse(await readJson(request));
      if (
        !proof.success ||
        !access.authorizeSession("directory", session, proof.data)
      ) {
        return reject(response, 403, "invalid_proof");
      }
      try {
        const directory = await listTerminals(coreSessions, environmentId);
        if (!access.hasSession(session))
          return reject(response, 401, "session_required");
        return send(response, 200, directory);
      } catch {
        return reject(response, 503, "core_unavailable");
      }
    }
    case "/api/layout":
    case "/api/layout/edit": {
      if (!session || !access.hasSession(session))
        return reject(response, 401, "session_required");
      const body = await readJson(request);
      const proof = proofSchema.safeParse(body);
      const editing = request.url === "/api/layout/edit";
      const purpose = editing ? "layout-edit" : "layout-read";
      if (
        !proof.success ||
        !access.authorizeSession(purpose, session, proof.data)
      )
        return reject(response, 403, "invalid_proof");
      const edit = editing ? layoutEditSchema.safeParse(body) : undefined;
      const target = edit ?? layoutTargetSchema.safeParse(body);
      if (!target.success) return reject(response, 400, "invalid_request");

      const controller = new AbortController();
      const unwatch = access.watchAccessSession(session, controller);
      try {
        const core = await coreSessions.find(
          target.data.coreId,
          controller.signal,
        );
        if (!core) return reject(response, 404, "core_unavailable");
        const documents = core.documents(controller.signal);
        if (!edit?.success) {
          const snapshot = await readLayout(documents);
          if (!access.hasSession(session))
            return reject(response, 401, "session_required");
          return send(response, 200, snapshot);
        }
        const result = await editLayout(documents, edit.data);
        if (!access.hasSession(session))
          return reject(response, 401, "session_required");
        if (result.kind === "conflict")
          return send(response, 409, result.snapshot);
        return send(response, 200, {
          snapshot: result.snapshot,
          obsolete: result.obsolete,
        });
      } catch {
        if (!access.hasSession(session))
          return reject(response, 401, "session_required");
        return reject(response, 503, "layout_unavailable");
      } finally {
        unwatch();
      }
    }
    case "/api/observe": {
      if (!session || !access.hasSession(session))
        return reject(response, 401, "session_required");
      const parsed = proofSchema
        .extend({ reference: terminalReferenceSchema })
        .safeParse(await readJson(request));
      if (!parsed.success) return reject(response, 400, "invalid_request");
      if (!access.authorizeSession("observe", session, parsed.data))
        return reject(response, 403, "invalid_proof");
      return streamTerminal(response, options, session, parsed.data.reference);
    }
    case "/api/terminal/control":
    case "/api/terminal/input": {
      if (!session || !access.hasSession(session))
        return reject(response, 401, "session_required");
      const body = await readJson(request);
      if (!access.hasSession(session))
        return reject(response, 401, "session_required");
      // 流 ID 在设备证明通过后签发，并绑定到当前访问会话。
      if (request.url === "/api/terminal/control") {
        const control = takeControlSchema.safeParse(body);
        if (!control.success) return reject(response, 400, "invalid_request");
        const result = await terminalControl.take(
          session,
          control.data,
          control.data.grid,
        );
        if (result === "conflict")
          return reject(response, 409, "control_changed");
        if (result === "unavailable")
          return reject(response, 503, "core_unavailable");
        if (!access.hasSession(session))
          return reject(response, 401, "session_required");
        return send(response, 200, result);
      }
      const input = terminalInputSchema.safeParse(body);
      if (!input.success) return reject(response, 400, "invalid_request");
      const result = terminalControl.write(
        session,
        input.data,
        input.data.command,
      );
      if (result === "conflict")
        return reject(response, 409, "control_changed");
      if (result === "unavailable")
        return reject(response, 503, "core_unavailable");
      return send(response, 200, { accepted: true });
    }
    case "/api/devices": {
      if (!session || !access.hasSession(session))
        return reject(response, 401, "session_required");
      const proof = proofSchema.safeParse(await readJson(request));
      if (!proof.success) return reject(response, 400, "invalid_request");
      const devices = access.trustedDevices(session, proof.data);
      if (!devices) return reject(response, 403, "invalid_proof");
      return send(response, 200, devices);
    }
    case "/api/devices/revoke": {
      if (!session || !access.hasSession(session))
        return reject(response, 401, "session_required");
      const proof = revokeDeviceSchema.safeParse(await readJson(request));
      if (!proof.success) return reject(response, 400, "invalid_request");
      const result = access.revokeDevice(
        session,
        proof.data,
        proof.data.deviceId,
      );
      if (result === "invalid_proof") return reject(response, 403, result);
      if (result === "current_device") return reject(response, 409, result);
      return send(response, 200, { revoked: true });
    }
    case "/api/logout": {
      if (session) access.disconnect(session);
      setSession("", 0);
      return send(response, 200, { disconnected: true });
    }
    default:
      return reject(response, 404, "not_found");
  }
}

async function streamTerminal(
  response: ServerResponse,
  { access, coreSessions, terminalControl, environmentId }: ApiOptions,
  session: string,
  reference: TerminalReference,
): Promise<void> {
  const controller = new AbortController();
  const { signal } = controller;
  const onClose = () => controller.abort();
  response.once("close", onClose);
  const unwatch = access.watchAccessSession(session, controller);
  let unwatchControl: (() => void) | undefined;
  function stopWatchingControl() {
    unwatchControl?.();
    unwatchControl = undefined;
  }
  signal.addEventListener("abort", stopWatchingControl, { once: true });
  const checkSession = setInterval(() => {
    if (!access.hasSession(session)) controller.abort();
  }, 1000);
  try {
    for await (const event of observeTerminal(
      coreSessions,
      environmentId,
      reference,
      signal,
    )) {
      if (signal.aborted || !access.hasSession(session)) break;
      if (!response.headersSent) {
        response.writeHead(200, {
          "Content-Type": "application/x-ndjson",
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        });
        unwatchControl = terminalControl.watch(reference, session, (event) => {
          if (response.destroyed) return;
          if (response.writableLength > 6 * 1024 * 1024) response.destroy();
          else response.write(JSON.stringify(event) + "\n");
        });
      }
      const payload =
        event.kind === "data"
          ? {
              kind: event.kind,
              data: Buffer.from(event.data).toString("base64"),
            }
          : event;
      if (!response.write(JSON.stringify(payload) + "\n")) {
        await once(response, "drain", { signal });
      }
    }
    if (!response.headersSent && !response.destroyed)
      reject(response, 401, "session_required");
  } catch (error) {
    if (signal.aborted && response.writableNeedDrain) {
      response.destroy();
    } else if (!response.headersSent && !response.destroyed) {
      if (signal.aborted || !access.hasSession(session))
        reject(response, 401, "session_required");
      else if (error instanceof TerminalUnavailable)
        reject(response, 404, "terminal_unavailable");
      else reject(response, 503, "core_unavailable");
    }
  } finally {
    clearInterval(checkSession);
    stopWatchingControl();
    signal.removeEventListener("abort", stopWatchingControl);
    unwatch();
    response.off("close", onClose);
    response.end();
  }
}
