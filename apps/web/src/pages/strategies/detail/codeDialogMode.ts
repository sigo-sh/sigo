// 代码弹窗的模式（查看 / 编辑与对比两块共用）。

export type CodeDialogMode =
  | { readonly kind: "view" }
  | { readonly kind: "edit" }
  | { readonly kind: "diff"; readonly baseVersionId: string };
