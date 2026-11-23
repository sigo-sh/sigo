import { useState } from "react";
import { View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import { useSharedValue } from "react-native-reanimated";
import Svg, { Polyline } from "react-native-svg";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { defineStory } from "../../gallery-kit/story";
import { areaCurvePoints, pointsToPolyline } from "../area-curve/areaCurveMath";
import {
  ScrubCrosshair,
  ScrubDot,
  ScrubReadout,
  ScrubTimestamp,
  type ScrubTrack,
} from "./ChartScrubLayer";
import { NO_HIT } from "./chartScrubMath";
import { useChartScrubGesture } from "./useChartScrubGesture";

const HEIGHT = 96;
const VALUES = [42, 45, 44, 48, 52, 50, 55, 53, 58, 61, 59, 64];
const READINGS = VALUES.map((value) => `${value}%`);
const TIMES = VALUES.map((_, index) => `Oct ${index + 1}`);

function Scrub() {
  const colors = useThemeColors();
  const [width, setWidth] = useState(0);
  const index = useSharedValue(NO_HIT);
  const points = areaCurvePoints(VALUES, width, HEIGHT, 8);
  const track: ScrubTrack = { index, points };
  const pan = useChartScrubGesture({ index, points, plotWidth: width });

  return (
    <View className="gap-2">
      <ScrubReadout
        index={index}
        values={READINGS}
        fallback={READINGS[READINGS.length - 1]}
        className="w-24 font-mono text-title text-foreground"
      />
      <GestureDetector gesture={pan}>
        <View
          className="h-24"
          onLayout={(event) => {
            const next = event.nativeEvent.layout.width;
            if (next !== width) setWidth(next);
          }}
        >
          {width > 0 && (
            <Svg width={width} height={HEIGHT}>
              <Polyline
                points={pointsToPolyline(points)}
                fill="none"
                stroke={colors.primary}
                strokeWidth={2}
              />
              <ScrubCrosshair
                track={track}
                top={0}
                bottom={HEIGHT}
                color={colors.mutedForeground}
              />
              <ScrubDot track={track} r={3.5} color={colors.primary} />
            </Svg>
          )}
          <ScrubTimestamp
            track={track}
            timestamps={TIMES}
            plotWidth={width}
            className="w-14 text-center text-caption text-muted-foreground"
          />
        </View>
      </GestureDetector>
    </View>
  );
}

export const story = defineStory({
  components: ["ScrubCrosshair", "ScrubDot", "ScrubReadout", "ScrubTimestamp"],
  summary:
    "图表横拖读数的共享视觉件（十字线 / 交点 / 读数 / 时间戳）+ useChartScrubGesture，全程 UI 线程。手搓 svg 轻图要拖读数时用。",
  cases: [{ label: "drag horizontally", Demo: Scrub }],
});
