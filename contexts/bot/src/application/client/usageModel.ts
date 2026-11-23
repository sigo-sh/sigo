// 用量页的展示分组（SIGLA-1665）：服务端已按日 × bot 聚合好，这里只按日分段、保留服务端顺序（新日在前），不做任何算术。
import type { UsageBucket } from "../../infrastructure/client/botUsageApi";

export interface UsageDay {
  readonly day: string;
  readonly buckets: readonly UsageBucket[];
}

export function groupUsageByDay(buckets: readonly UsageBucket[]): UsageDay[] {
  const days: { day: string; buckets: UsageBucket[] }[] = [];
  for (const bucket of buckets) {
    const last = days.at(-1);
    if (last?.day === bucket.day) last.buckets.push(bucket);
    else days.push({ day: bucket.day, buckets: [bucket] });
  }
  return days;
}
