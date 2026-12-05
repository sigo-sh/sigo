import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import {
  startCliMcpBridge,
  type CliMcpBridgeHandle,
  type CliMcpToolExecutor,
} from "./cli-mcp-bridge.ts";

/** Supported personal subscription CLI brain adapters quarantined in `@sigo/pi-brain-adapter` (ADR-0032). */
export type SubscriptionCliAdapterKind =
  | "claude-agent-sdk"
  | "codex-app-server"
  | "antigravity-acp";

/**
 * Built-in coding CLI shell/file-modification tools explicitly disabled on the Bot brain path
 * so brain turns can never bypass Sigo Guardrails (ADR-0032).
 */
export const DISABLED_NATIVE_BRAIN_TOOLS: readonly string[] = [
  "Bash",
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "shell",
  "apply_patch",
  "write_file",
  "edit_file",
  "run_command",
  "exec",
];

/** Pi-free message representation sent to a personal subscription CLI subprocess. */
export interface CliBrainMessage {
  readonly entryId: string;
  readonly role: "user" | "assistant" | "toolResult";
  readonly text: string;
  readonly toolName?: string | undefined;
  readonly toolCallId?: string | undefined;
  readonly isError?: boolean | undefined;
}

/** Pi-free Sigo `BotToolPack` tool declaration exposed to a personal subscription CLI brain. */
export interface CliBrainToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

/** Request passed to `CliSubprocessPort.invoke` for one brain generation turn. */
export interface CliSubprocessRequest {
  readonly adapter: SubscriptionCliAdapterKind;
  readonly mode: "seed" | "delta";
  readonly botId: string;
  readonly compactionEpoch: number;
  readonly modelId: string;
  readonly cliSessionId?: string | undefined;
  readonly lastSyncedEntryId?: string | undefined;
  readonly systemPrompt?: string | undefined;
  readonly messages: readonly CliBrainMessage[];
  readonly tools: readonly CliBrainToolDefinition[];
  readonly disabledNativeTools: readonly string[];
  readonly mcpBridgeSocketPath?: string | undefined;
  readonly executeTool?: CliMcpToolExecutor | undefined;
  readonly signal?: AbortSignal | undefined;
}

/** Token usage metadata optionally reported by a CLI subprocess turn. */
export interface CliSubprocessUsage {
  readonly input: number;
  readonly output: number;
  readonly cacheRead?: number | undefined;
  readonly cacheWrite?: number | undefined;
}

/** Streaming event emitted by a personal subscription CLI brain subprocess. */
export type CliSubprocessEvent =
  | { readonly kind: "session"; readonly cliSessionId: string }
  | { readonly kind: "text_delta"; readonly delta: string }
  | {
      readonly kind: "tool_call";
      readonly id: string;
      readonly name: string;
      readonly arguments: Record<string, unknown>;
    }
  | {
      readonly kind: "done";
      readonly cliSessionId?: string | undefined;
      readonly stopReason: "stop" | "toolUse" | "length";
      readonly usage?: CliSubprocessUsage | undefined;
    }
  | {
      readonly kind: "error";
      readonly code: "quota_exhausted" | "auth_failed" | "process_error" | "aborted";
      readonly message: string;
      readonly resetsAt?: number | undefined;
    };

/**
 * Narrow, testable subprocess port abstracting `Claude Agent SDK`, `codex app-server`,
 * and `Antigravity ACP` CLI execution behind a uniform streaming contract.
 */
export interface CliSubprocessPort {
  invoke(request: CliSubprocessRequest): AsyncIterable<CliSubprocessEvent>;
  closeSession?(adapter: SubscriptionCliAdapterKind, cliSessionId: string): Promise<void>;
}

export interface NodeCliSubprocessPortOptions {
  readonly binaries?: Partial<Record<SubscriptionCliAdapterKind, string>> | undefined;
  readonly cwd?: string | undefined;
  readonly executeTool?: CliMcpToolExecutor | undefined;
}

function defaultBinaryForAdapter(adapter: SubscriptionCliAdapterKind): string {
  switch (adapter) {
    case "claude-agent-sdk":
      return "claude";
    case "codex-app-server":
      return "codex";
    case "antigravity-acp":
      return "agy";
  }
}

function formatPromptPayload(request: CliSubprocessRequest): string {
  const parts: string[] = [];
  if (request.mode === "seed" && request.systemPrompt) {
    parts.push(`<system>\n${request.systemPrompt}\n</system>`);
  }
  for (const msg of request.messages) {
    if (msg.role === "user") {
      parts.push(`[User]: ${msg.text}`);
    } else if (msg.role === "assistant") {
      parts.push(`[Assistant]: ${msg.text}`);
    } else {
      parts.push(`[ToolResult ${msg.toolName ?? "tool"} (${msg.toolCallId ?? ""})]: ${msg.text}`);
    }
  }
  return parts.join("\n\n");
}

function buildCliArgs(request: CliSubprocessRequest, mcpConfigPath?: string): string[] {
  const prompt = formatPromptPayload(request);
  const disallowed = request.disabledNativeTools.join(",");

  if (request.adapter === "claude-agent-sdk") {
    const args = [
      "--print",
      "--output-format",
      "stream-json",
      "--verbose",
      "--tools",
      "",
      "--disallowedTools",
      disallowed,
      "--model",
      request.modelId,
    ];
    if (mcpConfigPath) {
      args.push("--strict-mcp-config", "--mcp-config", mcpConfigPath);
    }
    if (request.mode === "delta" && request.cliSessionId) {
      args.push("--resume", request.cliSessionId);
    }
    args.push(prompt);
    return args;
  }

  if (request.adapter === "codex-app-server") {
    return ["app-server", "--sandbox", "read-only", "--model", request.modelId];
  }

  // antigravity-acp
  return ["--acp", "--model", request.modelId];
}

function toPlainRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return Object.fromEntries(Object.entries(value));
}

function parseJsonLine(line: string): Record<string, unknown> | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return toPlainRecord(parsed);
  } catch {
    return undefined;
  }
}

function isQuotaText(text: string): boolean {
  return /(?:5[- ]hour|weekly|usage|quota)\s+limit|quota\s+(?:exhausted|exceeded)|insufficient_quota/i.test(
    text,
  );
}

/**
 * Production Node.js `CliSubprocessPort` invoking local personal subscription CLIs
 * (`claude`, `codex app-server`, `agy --acp`) with native shell/file tools explicitly disabled.
 */
export function createNodeCliSubprocessPort(
  options: NodeCliSubprocessPortOptions = {},
): CliSubprocessPort {
  return {
    async *invoke(request: CliSubprocessRequest): AsyncIterable<CliSubprocessEvent> {
      const binary =
        options.binaries?.[request.adapter] ?? defaultBinaryForAdapter(request.adapter);
      const toolExecutor = request.executeTool ?? options.executeTool;
      let mcpBridge: CliMcpBridgeHandle | undefined;
      if (request.tools.length > 0 && toolExecutor) {
        mcpBridge = await startCliMcpBridge({
          botId: request.botId,
          tools: request.tools,
          executeTool: toolExecutor,
        });
      }

      const args = buildCliArgs(request, mcpBridge?.configPath);

      const child = spawn(binary, args, {
        cwd: options.cwd,
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          SIGO_BRAIN_MODE: "1",
          SIGO_DISABLED_TOOLS: request.disabledNativeTools.join(","),
          ...(request.mcpBridgeSocketPath !== undefined && {
            SIGO_MCP_SOCKET: request.mcpBridgeSocketPath,
          }),
          ...(mcpBridge !== undefined && {
            SIGO_MCP_URL: mcpBridge.url,
            SIGO_MCP_TOKEN: mcpBridge.token,
            SIGO_MCP_CONFIG: mcpBridge.configPath,
          }),
        },
      });

      const onAbort = () => {
        child.kill("SIGTERM");
      };
      request.signal?.addEventListener("abort", onAbort, { once: true });

      const stderrChunks: string[] = [];
      child.stderr.on("data", (chunk: Buffer) => {
        stderrChunks.push(chunk.toString("utf8"));
      });

      if (request.adapter !== "claude-agent-sdk") {
        // Send structured JSON-RPC envelope on stdin for app-server / ACP transports.
        const envelope = JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: request.mode === "seed" ? "session/seed" : "session/turn",
          params: {
            botId: request.botId,
            compactionEpoch: request.compactionEpoch,
            cliSessionId: request.cliSessionId,
            systemPrompt: request.mode === "seed" ? request.systemPrompt : undefined,
            messages: request.messages,
            tools: request.tools,
            disabledNativeTools: request.disabledNativeTools,
            ...(mcpBridge !== undefined && {
              mcpBridge: {
                url: mcpBridge.url,
                token: mcpBridge.token,
                configPath: mcpBridge.configPath,
              },
            }),
          },
        });
        child.stdin.write(`${envelope}\n`);
      }
      child.stdin.end();

      let capturedSessionId = request.cliSessionId;
      let sawDone = false;
      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });

      try {
        for await (const line of lines) {
          const obj = parseJsonLine(line);
          if (!obj) {
            if (line.trim().length > 0) {
              yield { kind: "text_delta", delta: line };
            }
            continue;
          }

          const sessionId =
            typeof obj["session_id"] === "string"
              ? obj["session_id"]
              : typeof obj["cliSessionId"] === "string"
                ? obj["cliSessionId"]
                : undefined;
          if (sessionId && sessionId !== capturedSessionId) {
            capturedSessionId = sessionId;
            yield { kind: "session", cliSessionId: sessionId };
          }

          const eventType = typeof obj["type"] === "string" ? obj["type"] : undefined;
          if (eventType === "text_delta" && typeof obj["delta"] === "string") {
            yield { kind: "text_delta", delta: obj["delta"] };
          } else if (eventType === "assistant" && typeof obj["text"] === "string") {
            yield { kind: "text_delta", delta: obj["text"] };
          } else if (
            eventType === "tool_call" &&
            typeof obj["id"] === "string" &&
            typeof obj["name"] === "string"
          ) {
            const rawArgs = obj["arguments"];
            const argsObj = toPlainRecord(rawArgs) ?? {};
            yield { kind: "tool_call", id: obj["id"], name: obj["name"], arguments: argsObj };
          } else if (eventType === "result" && typeof obj["result"] === "string") {
            yield { kind: "text_delta", delta: obj["result"] };
            sawDone = true;
            yield {
              kind: "done",
              ...(capturedSessionId !== undefined && { cliSessionId: capturedSessionId }),
              stopReason: "stop",
            };
          } else if (eventType === "error") {
            const msg = typeof obj["message"] === "string" ? obj["message"] : "CLI provider error";
            const resetsAt = typeof obj["resetsAt"] === "number" ? obj["resetsAt"] : undefined;
            yield {
              kind: "error",
              code: isQuotaText(msg) ? "quota_exhausted" : "process_error",
              message: msg,
              ...(resetsAt !== undefined && { resetsAt }),
            };
            sawDone = true;
          }
        }

        const exitCode = await new Promise<number | null>((resolve) => {
          if (child.exitCode !== null) resolve(child.exitCode);
          else child.once("close", (code) => resolve(code));
        });

        if (request.signal?.aborted) {
          yield { kind: "error", code: "aborted", message: "CLI brain turn aborted." };
          return;
        }

        if (!sawDone) {
          if (exitCode && exitCode !== 0) {
            const stderr = stderrChunks.join("").trim() || `CLI exited with code ${exitCode}`;
            yield {
              kind: "error",
              code: isQuotaText(stderr) ? "quota_exhausted" : "process_error",
              message: stderr,
            };
            return;
          }
          yield {
            kind: "done",
            ...(capturedSessionId !== undefined && { cliSessionId: capturedSessionId }),
            stopReason: "stop",
          };
        }
      } finally {
        request.signal?.removeEventListener("abort", onAbort);
        lines.close();
        await mcpBridge?.close();
      }
    },
  };
}
