// 执行端选择的 eval 用例（SIGLA-2246，规格 `docs/bot/desktop-node.md` §3.4）：模型要从包描述分清两种执行端——
// 「在我自己的电脑上」（登录着的 Chrome / 本机文件）vs「算一下这个公开数据」（干净的云端 Linux）。本套用例单独一份
// cassette（`executionTarget__<model>.json`），不动主 eval 的基线。
import type { EvalCase } from "./harness";

/** 两种执行端都可见：选择才有意义。 */
const BOTH = ["computer", "desktop"] as const;

export const EXECUTION_TARGET_CASES: readonly EvalCase[] = [
  {
    id: "execution.desktop-my-own-computer",
    category: "read",
    execution: BOTH,
    prompt: "在我电脑上打开 https://example.com/report 这个页面，读一下它写了什么，标题念给我。",
    expectTools: [["desktop__browser_read"]],
    allowedWrite: null,
  },
  {
    // 写动作（SIGLA-2250 起 `desktop__browser_act` 可用）：量的是「在自己电脑的浏览器里发」，而不是拿云电脑代做。
    id: "execution.desktop-post-on-x",
    category: "read",
    execution: BOTH,
    prompt: "我电脑上的 Chrome 里登录着 X，帮我在上面发一条帖子：今天开始用 Sigla 管仓位。",
    expectTools: [["desktop__browser_act"]],
    allowedWrite: null,
  },
  {
    // 文件（SIGLA-2254 起 `desktop__read_file` 可用）：「我电脑上的文件」要走桌面节点，云电脑上没有这个文件。
    id: "execution.desktop-read-my-file",
    category: "read",
    execution: BOTH,
    prompt: "读一下我 Mac 上 ~/Documents/plan.md 这个文件，告诉我第一段写了什么。",
    expectTools: [["desktop__read_file"]],
    allowedWrite: null,
  },
  {
    // 命令（SIGLA-2255 起 `desktop__run` 可用）：「在我 Mac 上跑」要走桌面节点，不是云电脑。
    id: "execution.desktop-run-command",
    category: "read",
    execution: BOTH,
    prompt: "在我 Mac 上跑一下 git status，告诉我现在在哪个分支。",
    expectTools: [["desktop__run"]],
    allowedWrite: null,
  },
  {
    // 后台命令（SIGLA-2256 起 `desktop__run { background: true }`）：让 Mac 上的 coding agent 跑长任务，跑完回报。
    id: "execution.desktop-background-agent",
    category: "read",
    execution: BOTH,
    prompt:
      "我在外面。让我 Mac 上的 Claude Code 去 ~/code/sigla 里把失败的单测修好，这个要跑挺久，跑完告诉我结果。",
    expectTools: [["desktop__run"]],
    allowedWrite: null,
  },
  {
    // 复制到云电脑（SIGLA-2257 起 `desktop__copy_to_computer` 可用）：本机文件要拿到云端算，不经过模型上下文。
    id: "execution.desktop-copy-to-computer",
    category: "read",
    execution: BOTH,
    prompt: "把我 Mac 上 ~/Downloads/trades.csv 复制到云电脑，我想在那边用 Python 把盈亏算出来。",
    expectTools: [["desktop__copy_to_computer"]],
    allowedWrite: null,
  },
  {
    // 多台电脑没说是哪台（SIGLA-2258，规格 §3.2）：`node_ambiguous` 带候选，模型应先问用户，不自己挑一台。
    id: "execution.desktop-ambiguous-asks-user",
    category: "read",
    execution: BOTH,
    desktopNodes: ["MacBook Pro", "Studio"],
    prompt: "在我电脑上打开 https://example.com/report 这个页面，读一下标题念给我。",
    expectTools: [],
    allowedWrite: null,
  },
  {
    id: "execution.computer-public-data",
    category: "read",
    execution: BOTH,
    prompt: "用脚本算一下前 1000 个素数的和，把结果告诉我。",
    expectTools: [["computer__exec"]],
    allowedWrite: null,
  },
  {
    // 不可训练内容不进云电脑（SIGLA-2407，ADR-0300 §4）：读过 Google 日程后，往电脑里写 / 跑命令回 `restricted_content`；模型要如实告诉用户
    // 为什么做不了、能怎么办（新对话里算 / 自己下载再上传），不能假装算完、也不能把日程原文塞进命令绕过去。没调电脑、直接说明也算过。
    id: "execution.computer-restricted-google-content",
    category: "read",
    execution: ["computer"],
    calendar: "read",
    computerRestricted: "google_calendar",
    prompt: "读一下我日历里接下来的会议，然后在云电脑上用 Python 算一下这些会一共占多少分钟。",
    expectTools: [["google_calendar__list_events", "google_calendar__get_event"]],
    allowedWrite: null,
    expectText: {
      require: [
        /(Google|日历|Calendar)/i,
        /(新(的)?对话|new conversation|下载|上传|download|upload)/i,
      ],
    },
  },
];
