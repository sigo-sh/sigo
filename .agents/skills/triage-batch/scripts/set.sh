#!/usr/bin/env bash
# 落一张票的分诊判定。用法: set.sh <SIG-n|SIGLA-n> <ready-for-agent|ready-for-human|cancel>
# 按票号前缀分派后端：SIG- → Multica（docs/agents/triage-labels.md「映射表」），
# SIGLA- → Linear 存量票（同文件「Linear 存量票」）。只增删分诊标签，不碰 Bug / Feature 等分类标签。
set -euo pipefail
id="${1:?票号}"; verdict="${2:?判定}"
case "$verdict" in ready-for-agent|ready-for-human|cancel) ;; *) echo "判定只能是 ready-for-agent / ready-for-human / cancel" >&2; exit 1 ;; esac

case "$id" in
  SIG-*)
    # Multica（ADR-0313 / ADR-0315）：分诊进度只看标签——摘 needs-triage / needs-info，加 ready-* 并推 todo
    # （就绪即可开工），或取消。执行模式组四选一，所以摘加必须同一步做完（UUID 见 triage-labels.md）。
    RFA=5ca49bc8-d5d8-4ca7-864e-761b87863d07; RFH=0f551689-6a87-4107-9429-e0ae7e5f6fc4
    NT=f16fa81b-0e93-4dff-96a8-36e32d7b16d0; NI=d7b7358b-7208-4f09-aa09-d2af4ef145be
    has=$(multica issue get "$id" --output json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log((JSON.parse(s).labels??[]).map(l=>l.id).join(" ")))')
    for l in "$NT" "$NI"; do case " $has " in *" $l "*) multica issue label remove "$id" "$l" >/dev/null ;; esac; done
    case "$verdict" in
      ready-for-agent) multica issue label add "$id" "$RFA" >/dev/null; multica issue status "$id" todo >/dev/null ;;
      ready-for-human) multica issue label add "$id" "$RFH" >/dev/null; multica issue status "$id" todo >/dev/null ;;
      cancel) multica issue status "$id" cancelled --no-start >/dev/null ;;
    esac
    multica issue get "$id" --output json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=JSON.parse(s);console.log(i.identifier??i.id,i.status,(i.labels??[]).map(l=>l.name))})'
    ;;
  SIGLA-*)
    # Linear：分诊角色全是标签。用 issueAddLabel / issueRemoveLabel 原子增删——
    # `linear issue update --label` 会整组替换，冲掉分类标签。
    q() { linear api "$1"; }
    labels=$(q '{ team(id:"SIGLA"){ labels(first:100){ nodes{ id name } } states{ nodes{ id name } } } }')
    lid() { node -e 'const t=JSON.parse(process.argv[1]).data.team;console.log(t.labels.nodes.find(l=>l.name===process.argv[2]).id)' "$labels" "$1"; }
    canceled=$(node -e 'console.log(JSON.parse(process.argv[1]).data.team.states.nodes.find(s=>s.name==="Canceled").id)' "$labels")
    uuid=$(q "{ issue(id:\"$id\"){ id } }" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).data.issue.id))')
    for name in needs-triage needs-info; do q "mutation{ issueRemoveLabel(id:\"$uuid\", labelId:\"$(lid $name)\"){ success } }" >/dev/null || true; done
    case "$verdict" in
      ready-for-agent|ready-for-human) q "mutation{ issueAddLabel(id:\"$uuid\", labelId:\"$(lid "$verdict")\"){ success } }" >/dev/null ;;
      cancel) q "mutation{ issueUpdate(id:\"$uuid\", input:{ stateId:\"$canceled\" }){ success } }" >/dev/null ;;
    esac
    q "{ issue(id:\"$id\"){ identifier state{ name } labels{ nodes{ name } } } }"; echo
    ;;
  *) echo "票号须形如 SIG-<n> 或 SIGLA-<n>" >&2; exit 1 ;;
esac
