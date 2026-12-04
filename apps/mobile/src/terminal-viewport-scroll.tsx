import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";

interface TerminalViewportScrollProps {
  grid: { cols: number; cellWidth: number } | undefined;
  onLayout: (event: LayoutChangeEvent) => void;
  children: ReactNode;
}

const trackWidth = 50;

function clampOffset(offset: number, overflow: number) {
  return Math.max(0, Math.min(offset, overflow));
}

export function TerminalViewportScroll({ grid, onLayout, children }: TerminalViewportScrollProps) {
  const [frame, setFrame] = useState({ width: 0, height: 0 });
  const [contentWidth, setContentWidth] = useState(0);
  const [offset, setOffset] = useState(0);

  const overflow = contentWidth - frame.width;
  const position = clampOffset(offset, overflow);
  // 原生画布为物理像素取整预留半字符时，空白边缘不算列溢出。
  const visible =
    grid &&
    Number.isFinite(position) &&
    frame.width > 0 &&
    frame.height >= 36 &&
    overflow > 0 &&
    grid.cols * grid.cellWidth > frame.width;
  const edge = position <= 1 ? "left" : overflow - position <= 1 ? "right" : "middle";
  const thumbWidth = visible ? Math.max(2, (frame.width / contentWidth) * trackWidth) : 0;

  return (
    <>
      <ScrollView
        style={styles.scroll}
        horizontal
        nestedScrollEnabled
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          // 布局变宽时原生偏移会被夹紧，某些布局更新不发 scroll 事件。
          if (contentWidth > 0) setOffset((current) => clampOffset(current, contentWidth - width));
          setFrame({ width, height });
          onLayout(event);
        }}
        onContentSizeChange={(width) => {
          if (frame.width > 0) setOffset((current) => clampOffset(current, width - frame.width));
          setContentWidth(width);
        }}
        onScroll={({ nativeEvent }) => setOffset(nativeEvent.contentOffset.x)}
        scrollEventThrottle={16}
      >
        {children}
      </ScrollView>
      {visible && (
        <View
          accessible
          accessibilityLabel={`Viewport position: ${edge}, ${grid.cols} columns total`}
          pointerEvents="none"
          testID="terminal-viewport-position"
          className="absolute right-4 top-2 flex-row items-center gap-2 rounded-md border border-line bg-surface-float px-2 py-1"
        >
          <View style={styles.track} className="rounded-sm bg-fill-key">
            <View
              className="h-full rounded-sm bg-accent"
              style={{ width: thumbWidth, left: (position / overflow) * (trackWidth - thumbWidth) }}
            />
          </View>
          <Text className="text-caption text-fg-muted">{`${grid.cols} cols`}</Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  track: { width: trackWidth, height: 10 },
});
