# 批 pane：派发、brief、等待

多批设计票每批开一个 herdr pane 跑 `/design-edit`，编排者在主 pane 验收。pane 操作的通用用法见 `herdr` skill。

## 派发

```bash
P=$(~/.claude/skills/herdr-pipeline/scripts/launch-agent.sh SIG-<n>-b<k> opus)   # agent 名 sig-<n>-b<k>
herdr agent prompt sig-<n>-b<k> "<单行 brief>"
~/.claude/skills/herdr-pipeline/scripts/wait-settled.sh sig-<n>-b<k>              # run_in_background
```

开下一批前 `herdr pane close <上一批 pane>`。

## brief 模板

**单行**（多行会变成 pasted_content，`/design-edit` 不展开）。按下面的顺序拼，每段都要有：

```
/design-edit SIG-<n> 第 <k> 批（共 <N> 批串行，你只做本批）：<本批主题>。
内容：(1) … (2) …（照票面原文抄，含状态清单）。
落点：canvas <页> 页，<上一行文件>（y=<Y>，高 <H>）之下新起一行，行间 120px，先读 canvas.json 核实（页不存在就写「新建页 id <id>、名称 <Name>」）；文件名 web-<屏> / mobile-<屏>（lint 只认这两种前缀，自由命名写在板标题上）；web / mobile 规则 <三端排法、上 web 下 mobile 等>。
<本批特有约束：原生窗写死 pt、跟系统外观、复用上一批的 <板> 等>
要求：先读票 SIG-<n> 及全部 comment（前批拍板口径在里面，照它走）、<规格章节>、<ADR>、contexts/<ctx>/CONTEXT.md 术语；
功能已上线，先读现行实现（<文件或目录>）定内容和文案 msgid，稿与实现不一致的逐条列出、不静默择一；
稿没写死的口径按最佳实践自己拍板；稿上看得见的布局问题（挤压、截断、遮挡）在稿上画出解法，画不出列进待确认；本 brief 与 ADR 冲突时以 ADR 为准，照 ADR 画并在 comment 里报冲突，不改 ADR；
pnpm design:lint 绿 + 新屏用 node 跑 renderVals 校验 {{ }} key 齐全后发布，canvas.json 发布前重读只改自己的键；
发布后用 ego-browser-runner 在 Play 里自查亮暗两套（路径见 design-edit 的 canvas-mechanics.md「看渲染」）；
不跑 design-pull、不 commit，除必须改 kit 生成器外不改仓库文件；
做完在 SIG-<n> 用 multica CLI 发 comment（`multica issue comment add SIG-<n> --content-file <path>`；第 <k> 批：artboard 清单 + 与现行实现的偏差 + 拍板项 + 待确认项 + Play 截图路径），然后停下。
```

brief 里写的业务规则（权限、阈值、谁能做什么）带上出处（`ADR-xxxx §n` 或 PRD 条目），只写出处里有的；出处没写的口径交给批 pane 按最佳实践拍板，不在 brief 里自造。

修订指令同样单行，开头写「第 <k> 批验收：」，列裁决与要改的点，结尾固定为「改完 design:lint 绿再发布，Play 复看改动板，在 SIG-<n> 追加 comment『第 <k> 批裁决与修订』（含版本号），停下」。

## 等待与读结果

- `wait-settled.sh` 返回 `idle` / `done`：`herdr agent read sig-<n>-b<k> --source recent-unwrapped --lines 80` 读总结，再进 SKILL.md 第 3 步验收。
- 返回 `blocked`：它在提问，读屏按最佳实践答。
- 读屏时 pane 输入框里出现的整句文字多半是 Claude Code 的提示建议（ghost text），不是大佬输入；裁决一律由你发单行指令，不替它按回车。大佬确实在 pane 里回复过的（`wait-settled` 返回后 pane 又转 working），等它再次停下后照常验收。
