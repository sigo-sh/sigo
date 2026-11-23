#!/usr/bin/env bash
# 编排者核对一张票是否已分诊落地：打印状态、标签、最新一条评论开头（应以 `## Triage` 开头）。
# 用法: check.sh <SIG-n|SIGLA-n>
set -euo pipefail
id="${1:?票号}"
case "$id" in
  SIG-*)
    multica issue get "$id" --output json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=JSON.parse(s);console.log(i.status,(i.labels??[]).map(l=>l.name))})'
    multica issue comment list "$id" --output json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const c=JSON.parse(s);const a=Array.isArray(c)?c:(c.comments??[]);const l=a.at(-1);console.log(l?String(l.content).slice(0,160).replace(/\n/g," "):"（无评论）")})'
    ;;
  SIGLA-*)
    linear api "{ issue(id:\"$id\"){ state{ name } labels{ nodes{ name } } comments(first:100){ nodes{ createdAt body } } } }" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const i=JSON.parse(s).data.issue;const c=[...i.comments.nodes].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).at(-1);console.log(i.state.name,i.labels.nodes.map(l=>l.name));console.log(c?c.body.slice(0,160).replace(/\n/g," "):"（无评论）")})'
    ;;
  *) echo "票号须形如 SIG-<n> 或 SIGLA-<n>" >&2; exit 1 ;;
esac
