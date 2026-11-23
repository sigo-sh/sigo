// 「是不是同一个本地日」（SIGLA-2331 遗留：两壳各有一份 toDateString 比较，归内核）：
// 到期 / 静音时刻是当天就只写时刻（14:30），否则写日期。按运行环境的本地时区判。
export function isSameLocalDay(atMs: number, nowMs: number): boolean {
  return new Date(atMs).toDateString() === new Date(nowMs).toDateString();
}
