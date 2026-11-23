#!/usr/bin/env python3
"""PreToolUse 判定：ego-browser / agent-device 的驱动调用弹给 Sonnet 子 Agent。

入口是同名 .sh（做廉价预筛），本文件拿 stdin 上的 payload 出裁决。

为什么要弹：驱动类任务是「一屏一屏试」的高轮次低推理工作，跑在主线程会把 snapshot /
console / 网络日志全灌进主上下文，几十轮就把长会话吃干净——而这些中间态对主线程零价值，
它只要结论 + 证据路径。Sonnet 跑这类活够用且快。

递归怎么断：PreToolUse payload 里主线程**没有** agent_type 字段，子 Agent **有**
（实测 CC 2.1.220，字段 agent_type + agent_id）。子 Agent 里的同类调用直接放行。

判定走**命令位**而非全文匹配：只有这俩二进制真被当命令调起来才拦。`grep -rn agent-device`、
`cat .../ego-browser/SKILL.md`、commit message 里提到这俩词——都照过。
"""

import json
import re
import shlex
import sys

BROWSER = "ego-browser-runner"
DEVICE = "agent-device-runner"
BINS = {"ego-browser": BROWSER, "agent-device": DEVICE}

# 包管理器 / 修饰前缀：剥掉后再看真正的命令名。
RUNNERS = {
    "pnpm", "npm", "npx", "yarn", "bun", "bunx",
    "exec", "command", "env", "xargs", "time", "nohup", "nice", "sudo",
}
# runner 的子命令，不是目标二进制名。
RUNNER_SUBCMDS = {"exec", "run", "dlx", "x"}
# `sh -c "<真正的命令>"`：要钻进字符串里再判一层。
SHELLS = {"sh", "bash", "zsh", "dash", "ksh"}
# shell 的命令分隔符（punctuation_chars 会把它们切成独立 token）。
SEPARATORS = {";", "|", "||", "&", "&&", "(", ")", "\n"}

ENV_ASSIGN = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=.*", re.DOTALL)
# `<<EOF` / `<<-'EOF'` 的开标记。`(?<!<)`+`(?!<)` 排掉 herestring `<<<`。
HEREDOC_OPEN = re.compile(r"(?<!<)<<(?!<)-?\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1")


def strip_heredoc_bodies(cmd):
    """摘掉 heredoc 正文后再交给词法器。

    正文是**喂给命令的数据**，不是命令。但 shlex 照命令切它：一段
    `git commit -F - <<'MSG' … Skill(ego-browser) … MSG` 里，ASCII 圆括号会被当成
    subshell 分隔符，`ego-browser` 就落到了「命令位」上——实测误拦过本仓自己的 commit。
    引号参数（`-m '…(ego-browser)…'`）没有这个问题：引号内整段是一个 token。
    """
    lines = cmd.split("\n")
    kept = []
    i = 0
    while i < len(lines):
        line = lines[i]
        kept.append(line)
        delimiters = [m.group(2) for m in HEREDOC_OPEN.finditer(line)]
        i += 1
        # 一行可以开多个 heredoc（`cmd <<A <<B`），正文按开标记顺序依次出现。
        for delimiter in delimiters:
            while i < len(lines) and lines[i].strip() != delimiter:
                i += 1
            i += 1  # 跳过结束行本身
    return "\n".join(kept)


def tokenize(cmd):
    """按 shell 词法切 token：引号成对、`;`/`&&`/`|` 独立成 token。

    引号不闭合（heredoc 正文里很常见）会抛 ValueError，交给调用方降级。
    """
    lexer = shlex.shlex(cmd, posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    lexer.commenters = ""  # `#` 在 shell 命令里不一定是注释，别吞掉后半段
    return list(lexer)


def invoked_binary(tokens):
    """取一个命令段真正调起来的二进制名，剥掉环境变量赋值与 runner 前缀。

    返回 (二进制名, `sh -c` 的内嵌命令或 None)。
    """
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if ENV_ASSIGN.fullmatch(tok):  # FOO=bar / FOO=a b（shlex 已把引号拆掉）
            i += 1
            continue
        name = tok.rsplit("/", 1)[-1]
        if name in SHELLS and i + 2 < len(tokens) and tokens[i + 1] == "-c":
            return name, tokens[i + 2]
        if name in RUNNERS:
            i += 1
            # 跳过 runner 自己的子命令与 flag（pnpm exec / xargs -n1 / env -i …）
            while i < len(tokens) and (tokens[i] in RUNNER_SUBCMDS or tokens[i].startswith("-")):
                i += 1
            continue
        return name, None
    return None, None


def scan(cmd, depth=0):
    """扫一条 bash 命令，返回该弹去哪个子 Agent（没命中则 None）。"""
    if depth > 3:  # `sh -c` 套娃的兜底
        return None
    try:
        tokens = tokenize(strip_heredoc_bodies(cmd))
    except ValueError:
        # 词法切不动（引号不闭合）：降级成朴素切分。宁可漏判也不误判——
        # 这条路上拿不到可靠的引号边界，激进匹配会把 commit message 之类误伤。
        tokens = cmd.split()

    segment = []
    for tok in tokens + [";"]:
        if tok in SEPARATORS:
            if segment:
                name, inner = invoked_binary(segment)
                if inner is not None:
                    hit = scan(inner, depth + 1)
                    if hit:
                        return hit
                elif name in BINS:
                    return BINS[name]
            segment = []
            continue
        segment.append(tok)
    return None


def decide(payload):
    """吃一份 PreToolUse payload，返回该弹去的子 Agent 名（不该弹则 None）。"""
    # 子 Agent 调用 —— 放行，否则就是死循环。
    if payload.get("agent_type"):
        return None

    tool = payload.get("tool_name", "")
    tool_input = payload.get("tool_input") or {}

    if tool == "Skill":
        if (tool_input.get("skill") or tool_input.get("name") or "") == "ego-browser":
            return BROWSER
    elif tool == "Bash":
        return scan(tool_input.get("command") or "")
    return None


def main():
    try:
        payload = json.load(sys.stdin)
    except Exception:
        return

    target = decide(payload)

    # `--target`：只吐子 Agent 名（没命中则什么都不吐）。给非 Claude Code 的 harness 复用
    # 同一份判定——pi 的 extension 走这条，免得把命令位解析在 TS 里再写一遍然后两头漂。
    if "--target" in sys.argv:
        if target:
            print(target)
        return

    if not target:
        return

    what = "浏览器" if target == BROWSER else "iOS simulator 设备"
    reason = (
        f"主线程不直接驱动{what}——这活归 `{target}` 子 Agent（Sonnet）。\n\n"
        f'改调 Agent 工具：subagent_type="{target}"，prompt 里带全它需要的上下文：\n'
        "  · 要验 / 要查的**具体**目标（哪个页面或屏、哪个改动、期望什么行为）\n"
        "  · 相关文件路径与本轮已知的背景（它看不见你的对话）\n"
        "  · 明确要它交回：结论 + 截图绝对路径 + 关键报错那一行 + 复现步骤\n\n"
        "它自己会去读 ego-browser / sigla-browser / verify / verify-mobile 等 skill，"
        "你不用先替它读。"
    )

    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason,
        }
    }))


main()
