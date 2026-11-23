// 不可训练内容的占位串（ADR-0299 §5 第 3 条）：这次模型调用用的不是不训练的模型时，上下文里不可训练的内容换成它。
// 住契约包：核心的投影兜底、Routine 视图与 skills 的读路径共用同一句，免得互引。

export const NO_TRAINING_WITHHELD_TEXT =
  "[Content withheld: this model may retain or train on data.]";
