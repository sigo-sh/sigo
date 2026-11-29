// 手机慢动作抽查：人工从高帧率视频里数出「按键压到底」与「字符出现」的帧号，
// 换算成延迟后和自动工具同终端同刷新率的中位数对比，误差应在一个显示帧以内。
import { z } from "zod";

import { summarizeLatencies } from "./stats.ts";

export const calibrationSchema = z.object({
  terminal: z.string().min(1),
  refreshHz: z.number().positive(),
  fps: z.number().positive(),
  presses: z
    .array(
      z
        .object({
          keyFrame: z.number().int().nonnegative(),
          glyphFrame: z.number().int().nonnegative(),
        })
        .refine((p) => p.glyphFrame >= p.keyFrame, "glyphFrame 不能早于 keyFrame"),
    )
    .min(1),
});

export type Calibration = z.infer<typeof calibrationSchema>;

export type CalibrationResult = {
  calibration: Calibration;
  slowMotionP50: number;
  toolP50: number;
  // 慢动作减工具，正值表示工具少算了这么多（面板扫描、像素响应、键盘扫描）
  deltaMs: number;
  frameBudgetMs: number;
  withinOneFrame: boolean;
};

export function parseCalibrations(text: string): Calibration[] {
  const parsed = z.array(calibrationSchema).safeParse(JSON.parse(text) as unknown);
  if (!parsed.success) throw new Error(`慢动作抽查文件格式不对：${parsed.error.message}`);
  return parsed.data;
}

export function compareCalibration(calibration: Calibration, toolP50: number): CalibrationResult {
  const latencies = calibration.presses.map(
    (p) => ((p.glyphFrame - p.keyFrame) * 1000) / calibration.fps,
  );
  const slowMotionP50 = summarizeLatencies(latencies).p50;
  const deltaMs = slowMotionP50 - toolP50;
  const frameBudgetMs = 1000 / calibration.refreshHz;
  return {
    calibration,
    slowMotionP50,
    toolP50,
    deltaMs,
    frameBudgetMs,
    withinOneFrame: Math.abs(deltaMs) <= frameBudgetMs,
  };
}
