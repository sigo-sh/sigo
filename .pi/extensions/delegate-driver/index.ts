/**
 * Sigla delegate-driver —— 把 ego-browser / agent-device 驱动从主线程弹到子 Agent。
 *
 * 与 Claude Code 侧（.claude/hooks/pre-tool-delegate-driver.*）同一套意图、同一份判定：
 * 驱动类任务是「一屏一屏试」的高轮次低推理工作，跑在主线程会把 snapshot / console /
 * 网络日志全灌进主上下文，几十轮就把长会话吃干净——而这些中间态对主线程零价值，
 * 它只要结论 + 证据路径。
 *
 * 两件事：
 *   1. `tool_call` 拦 bash / skill 里对这俩二进制的**调起**，block 并指回 delegate_driver
 *   2. `delegate_driver` 工具：起一个独立 `pi` 子进程跑 .pi/agents/<name>.md 定义的执行体
 *
 * 判定不在这里重写：shell 命令位解析走 .claude/hooks/pre-tool-delegate-driver.py --target，
 * 与 Claude Code 共用同一份实现和同一套 26 条用例。在 TS 里再写一遍必然两头漂。
 *
 * 递归怎么断：子进程带 SIGLA_DELEGATE_CHILD=1，本 extension 见到就整个不装载。
 * 这里不用 Claude Code 那套 agent_type 判别——子 Agent 是我们自己 spawn 的独立进程，
 * 环境变量是最直接可靠的标记。
 */

import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { StringEnum } from "@earendil-works/pi-ai";
import {
  isToolCallEventType,
  parseFrontmatter,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const CHILD_ENV = "SIGLA_DELEGATE_CHILD";
const AGENT_NAMES = ["ego-browser-runner", "agent-device-runner"] as const;
type AgentName = (typeof AGENT_NAMES)[number];

interface AgentDef {
  name: string;
  tools?: string;
  model?: string;
  systemPrompt: string;
}

/** 从 cwd 往上找带 .pi/agents 的仓库根。worktree 里跑也能找到。 */
function findAgentsDir(cwd: string): string | null {
  let dir = cwd;
  for (;;) {
    const candidate = path.join(dir, ".pi", "agents");
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function loadAgent(cwd: string, name: AgentName): AgentDef | null {
  const dir = findAgentsDir(cwd);
  if (!dir) return null;
  const file = path.join(dir, `${name}.md`);
  if (!fs.existsSync(file)) return null;

  const { frontmatter, body } = parseFrontmatter<{
    tools?: unknown;
    model?: unknown;
  }>(fs.readFileSync(file, "utf-8"));

  return {
    name,
    tools: typeof frontmatter.tools === "string" ? frontmatter.tools : undefined,
    model: typeof frontmatter.model === "string" ? frontmatter.model : undefined,
    systemPrompt: body,
  };
}

/**
 * 问 Claude Code 那份判定：这次调用该不该弹，弹给谁。
 *
 * 先做廉价字符串预筛——判定脚本要起一次 python3（~35ms），而 bash 是最高频工具，
 * 99% 的调用跟这俩二进制无关，不筛就是每次 tool_call 白付一次冷启动。
 */
function decideTarget(cwd: string, payload: Record<string, unknown>): AgentName | null {
  const serialized = JSON.stringify(payload);
  if (!serialized.includes("ego-browser") && !serialized.includes("agent-device")) return null;

  // 锚到仓库根而不是 cwd——在子目录里起 pi 也要找得到判定脚本。
  const agentsDir = findAgentsDir(cwd);
  if (!agentsDir) return null;
  const judge = path.resolve(
    agentsDir,
    "..",
    "..",
    ".claude",
    "hooks",
    "pre-tool-delegate-driver.py",
  );
  if (!fs.existsSync(judge)) return null;

  const out = spawnSync("python3", [judge, "--target"], {
    input: serialized,
    encoding: "utf-8",
    timeout: 5000,
  });

  const target = (out.stdout || "").trim();
  return (AGENT_NAMES as readonly string[]).includes(target) ? (target as AgentName) : null;
}

function blockReason(target: AgentName): string {
  const what = target === "ego-browser-runner" ? "浏览器" : "iOS simulator 设备";
  return [
    `主线程不直接驱动${what}——这活归 \`${target}\` 子 Agent。`,
    "",
    `改调 delegate_driver 工具（agent="${target}"），task 里带全它需要的上下文：`,
    "  · 要验 / 要查的**具体**目标（哪个页面或屏、哪个改动、期望什么行为）",
    "  · 相关文件路径与本轮已知的背景（它看不见你的对话）",
    "  · 明确要它交回：结论 + 截图绝对路径 + 关键报错那一行 + 复现步骤",
    "",
    "它自己会去载入 ego-browser / sigla-browser / verify / verify-mobile 等 skill，你不用先替它读。",
  ].join("\n");
}

async function runAgent(
  agent: AgentDef,
  task: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<string> {
  // --append-system-prompt 收的是文件路径，且是 append 而非替换——保住 pi 自己那套
  // 工具用法基线，我们的 agent 正文叠在上面。
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "sigla-delegate-"));
  const promptFile = path.join(tmpDir, `${agent.name}.md`);
  await fs.promises.writeFile(promptFile, agent.systemPrompt, "utf-8");

  const args = ["-p", "--no-session", "--append-system-prompt", promptFile];
  if (agent.model) args.push("--model", agent.model);
  if (agent.tools)
    args.push(
      "--tools",
      agent.tools
        .split(",")
        .map((t) => t.trim())
        .join(","),
    );
  args.push(`Task: ${task}`);

  try {
    return await new Promise<string>((resolve, reject) => {
      const child = spawn(process.env.PI_BIN || "pi", args, {
        cwd,
        env: { ...process.env, [CHILD_ENV]: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      });

      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (c) => {
        stdout += String(c);
      });
      child.stderr.on("data", (c) => {
        stderr += String(c);
      });

      const onAbort = () => child.kill("SIGTERM");
      signal?.addEventListener("abort", onAbort, { once: true });

      child.on("error", reject);
      child.on("close", (code) => {
        signal?.removeEventListener("abort", onAbort);
        if (code === 0) resolve(stdout.trim());
        // 非零码把 stderr 尾巴带回去——子 Agent 起不来时，主线程要能看见为什么。
        else reject(new Error(`pi 子进程退出码 ${code}：${stderr.trim().slice(-2000)}`));
      });
    });
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
}

export default function (pi: ExtensionAPI) {
  // 子进程里整个不装载：不拦（否则死循环）、也不再往下 fan out。
  if (process.env[CHILD_ENV]) return;

  pi.registerTool({
    name: "delegate_driver",
    label: "Delegate Driver",
    description:
      "把浏览器（ego-browser）或 iOS simulator 设备（agent-device）驱动任务交给专职子 Agent 执行，" +
      "返回它的结论与证据路径。子 Agent 跑在独立进程与独立上下文里，中间的 snapshot / console / " +
      "网络日志不会进本会话。",
    promptSnippet: "把 ego-browser / agent-device 驱动任务交给专职子 Agent",
    promptGuidelines: [
      "需要开浏览器或驱动 iOS simulator 时用 delegate_driver，不要自己调 ego-browser / agent-device。",
      "delegate_driver 的 task 要自带完整上下文：子 Agent 看不到本会话的对话历史。",
    ],
    parameters: Type.Object({
      agent: StringEnum(AGENT_NAMES),
      task: Type.String({
        description:
          "交给子 Agent 的完整任务描述：具体目标、相关文件路径、已知背景，以及要它交回什么证据。",
      }),
    }),

    async execute(_toolCallId, params, signal, onUpdate, ctx) {
      const agent = loadAgent(ctx.cwd, params.agent);
      if (!agent) {
        return {
          content: [
            {
              type: "text" as const,
              text: `找不到 agent 定义：.pi/agents/${params.agent}.md（从 ${ctx.cwd} 往上找）`,
            },
          ],
        };
      }

      onUpdate?.({
        content: [
          { type: "text" as const, text: `${agent.name} 执行中（${agent.model ?? "默认模型"}）…` },
        ],
      });

      try {
        const output = await runAgent(agent, params.task, ctx.cwd, signal);
        return { content: [{ type: "text" as const, text: output || "(子 Agent 无输出)" }] };
      } catch (err) {
        return {
          content: [
            { type: "text" as const, text: `子 Agent 执行失败：${(err as Error).message}` },
          ],
        };
      }
    },
  });

  // 只拦 bash。Claude Code 那边还拦 Skill(ego-browser)，pi 这里没有对应面：skill 不是
  // 工具，是 `read` 一份 SKILL.md（判定脚本本就放行读文档）。驱动动作恒经 bash，拦这一道够。
  pi.on("tool_call", (event, ctx) => {
    if (!isToolCallEventType("bash", event)) return;

    const target = decideTarget(ctx.cwd, {
      tool_name: "Bash",
      tool_input: { command: event.input.command },
    });
    if (target) return { block: true, reason: blockReason(target) };
  });
}
