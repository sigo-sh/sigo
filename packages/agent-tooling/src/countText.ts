/**
 * tool 描述里的整数写法（`2,000`）：与 `toLocaleString("en-US")` 逐字相同，但不碰 Intl。描述在模块顶层拼，Intl 首次使用要
 * 初始化 ICU，会把这笔开销算进 Worker 启动 CPU（有硬上限，SIG-228 跟进）。
 */
export function countText(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
