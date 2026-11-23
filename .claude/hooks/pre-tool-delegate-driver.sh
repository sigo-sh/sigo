#!/usr/bin/env bash
# PreToolUse hook：把浏览器（ego-browser）与设备（agent-device）驱动从主线程弹到 Sonnet 子 Agent。
# 判定逻辑在同名 .py 里，本文件只做两件事：**廉价预筛** + 把 payload 从 stdin 递过去。
#
# 为什么要预筛：matcher 是 `Skill|Bash`，而 Bash 是全仓最高频工具，99% 的调用跟这俩二进制
# 无关。不筛就是每次 Bash 都白付一次 python3 冷启动（实测 36.6ms）。下面这个 case 让绝大
# 多数调用在 bash 内就返回，python 只在真有嫌疑时才起。
#
# 为什么走 stdin 不走 argv：payload 里的 command 长度不定，塞进 argv 撞 ARG_MAX 时
# execve 返回 E2BIG，hook 以非 2 码退出 = 静默 fail-open，闸悄悄失效且无任何提示。
# 代码进 argv（定长）、数据进 stdin（无上限）——与 pre-write-placement-advisor.sh 同构。

INPUT=$(cat)

# 连字符串都不含就不可能命中命令位，直接放行。
case "$INPUT" in
  *ego-browser* | *agent-device*) ;;
  *) exit 0 ;;
esac

printf '%s' "$INPUT" | exec python3 "$(dirname "${BASH_SOURCE[0]}")/pre-tool-delegate-driver.py"
