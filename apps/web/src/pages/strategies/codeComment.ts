// 代码行是不是注释（只读代码与对比里弱化显示）。
export const isComment = (text: string) => text.trim().startsWith("//");
