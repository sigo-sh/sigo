// 云电脑镜像清单（ADR-0254 §4，规格 `docs/bot/computer.md` §2.1）：单一来源。`computer__exec` 的 description 由它生成，
// `apps/bot/computer/Dockerfile` 由 apps/bot 的单测对照它校验（版本 LABEL、基底、apt 包、Node 来源）。不预装下单库或 venue
// SDK（ADR-0260 §1）。版本号变即 snapshot 失效（ADR-0254 §4），只随发版变更、不自动跟上游。

export const COMPUTER_IMAGE = {
  /** 镜像版本：改 Dockerfile 必须同时改这里（Dockerfile `LABEL sigla.computer.image-version`）。 */
  version: "2026.11.16",
  base: "debian:bookworm-slim",
  /** Node LTS 从官方镜像拷 `/usr/local`（Debian 自带的 nodejs 已过 LTS）。 */
  node: { image: "node:24-bookworm-slim", label: "Node.js 24 LTS (node, npm)" },
  /** Python 3 与预装库：走 Debian 打包（读系统证书库，出网 CA 装进系统库即生效，SIGLA-2192 FINDINGS §4）。 */
  python: {
    label: "Python 3",
    modules: ["pandas", "numpy", "matplotlib", "requests"],
  },
  cli: ["curl", "jq", "git", "unzip"],
  /**
   * 连接代理客户端（ADR-0300 §2）：`sigla connectors` CLI 与同名 Python / Node 模块，源在 `apps/bot/computer/sigla/`。不进预装摘要
   *（exec description 另有一段专讲）。
   */
  connectorClient: {
    cliPath: "/usr/local/bin/sigla",
    pythonPackage: "/usr/lib/python3/dist-packages/sigla",
    nodeModule: "/usr/local/lib/node_modules/sigla",
  },
  /** Dockerfile 里 `apt-get install` 必须出现的包（另有 bash / tini / procps / ca-certificates 等运行时依赖，不进描述）。 */
  aptPackages: [
    "python3",
    "python3-pip",
    "python3-venv",
    "python3-pandas",
    "python3-numpy",
    "python3-matplotlib",
    "python3-requests",
    "librsvg2-bin",
    "curl",
    "jq",
    "git",
    "unzip",
    "tini",
    "procps",
    "ca-certificates",
  ],
} as const;

/** 给模型看的预装清单一行（exec description 用）。 */
export function computerImageSummary(image: typeof COMPUTER_IMAGE = COMPUTER_IMAGE): string {
  return [
    `${image.python.label} with ${image.python.modules.join(", ")}`,
    image.node.label,
    image.cli.join(", "),
  ].join("; ");
}
