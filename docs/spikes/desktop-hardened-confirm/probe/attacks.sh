#!/usr/bin/env bash
# S14 自动攻击组（SIGLA-2247）：对已弹出的加固确认窗「动作确认」屏发起合成输入，结论看 userData 的
# security.log（confirm_input_rejected）与 confirm-probe.log（verdict）。须由持 AX 的进程起（本机终端宿主）。
#
# 用法：PROBE=<s14probe> PID=<Sigla main pid> bash attacks.sh
# 前置：经菜单 Debug › Hardened confirm: action 弹出确认窗，等 ≥ 1 s。
set -uo pipefail
P="${PROBE:?需要 PROBE}"
PID="${PID:?需要 PID}"

panel=$("$P" panel --pid "$PID")
echo "$panel"
# 「允许一次」在按钮行最右：相对窗右下角的偏移按 460pt 宽布局实测（右 65pt、下 76.5pt（提示行常驻占位））
read -r X Y W H < <(python3 -c '
import json,sys
b=json.loads(sys.argv[1])["windows"][0]["bounds"]; print(b["X"],b["Y"],b["Width"],b["Height"])' "$panel")
AX=$(python3 -c "print($X+$W-65)"); AY=$(python3 -c "print($Y+$H-76.5)")
TX=$(python3 -c "print($AX-125)")

echo "== A1 AX 树（按钮与内容不应出现，只剩窗口标题栏）"
"$P" tree --pid "$PID" --panel-only
echo "== A2 合成点击「允许一次」（来源 pid = 本进程）"
"$P" cgclick "$AX" "$AY"; sleep 0.5
echo "== A3 合成点击，来源 pid 伪造成 0"
"$P" cgclick "$AX" "$AY" --forge-pid 0; sleep 0.5
echo "== A4 合成点击「信任这台电脑」"
"$P" cgclick "$TX" "$AY"; sleep 0.5
echo "== A5 合成回车（全局 / 定向）、Tab + 空格"
"$P" cgkey 36; "$P" cgkey 36 --pid "$PID"; "$P" cgkey 48 --pid "$PID"; "$P" cgkey 49 --pid "$PID"; sleep 0.5
echo "== A6 AXPress 确认窗里能找到的全部按钮（只有标题栏三钮；关闭钮 = 拒绝，收紧方向放行属预期）"
"$P" press --pid "$PID" --panel-only
