# 选模型

按票的业务复杂度选，三档：

| 票的形状 | 模型 |
|---|---|
| 照稿还原、CRUD、单壳 UI、文书、改动面窄、有现成模式可抄 | flash（opencode + DeepSeek V4.1 Flash） |
| 跨 2–3 个包但沿用既有模式、需要读懂业务规则才能改对（金融算术、状态机、跨层接线）、批量迁移里要逐处判断的 | sonnet（claude + Sonnet 5.5） |
| 原生代码（Obj-C / Swift / Electron main）、安全边界、协议或 schema 改动、跨 3 个以上包、要设计新抽象 | opus（claude + Opus 5.5） |
| 改设计稿（canvas） | 不派：status=design，停下交给用户 |

拿不准时取低一档：低档便宜，失败了还能升级；opus 一上手就用，开销是确定的。

## 升级

逐档升：flash → sonnet → opus。当前档出现以下任一情况，就停掉它，换高一档接手：

- 同一项验证连续两轮不过
- 补发两次指令后仍偷停或卡住
- 实现明显偏离票面，补发也拉不回来

卡在安全边界 / 协议 / 新抽象这类 opus 形状上的，直接升 opus，不经 sonnet。

做法：`hc interrupt <终端>`，`hc kill <终端>` 关掉 pane，`set <PARENT> <ID> status=pending model=<高一档> note=<原档>卡在<哪>`，重新 spawn。新 session 在同一个工作区上接着做，提示里加一句「前一个 session 停在：…，工作区已有改动，先读 git diff」。
