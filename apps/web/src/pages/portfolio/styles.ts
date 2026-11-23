// Portfolio 壳内共享的样式常量与 tone→className 映射（纯展示，无业务派生）。

export const cardClassName = "bg-card text-card-foreground ring-border rounded-container ring-1";
export const mutedTextClassName = "text-muted-foreground";
export const upTextClassName = "text-long";
export const downTextClassName = "text-short";
export const accentTextClassName = "text-primary";

export function toneClassName(tone: "up" | "down" | "neutral"): string {
  if (tone === "up") return upTextClassName;
  if (tone === "down") return downTextClassName;
  return mutedTextClassName;
}
