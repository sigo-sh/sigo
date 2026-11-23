import { requireNativeView } from "expo";
import { useEffect, useEffectEvent, useRef, useState, type Ref } from "react";
import {
  BackHandler,
  Button,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import type { TerminalGrid } from "@herdbeat/terminals/contract";
import { EnvironmentError, observeTerminal } from "./environment-api";
import type { TerminalLink } from "./terminal-link";

interface GridMetrics extends TerminalGrid {
  cellWidth: number;
  cellHeight: number;
  pixel: number;
}

interface TerminalSurface {
  write(data: string): Promise<void>;
  viewportText(): Promise<string>;
}

const NativeTerminal = requireNativeView<{
  readOnly: true;
  fontSize: number;
  style: ViewStyle;
  theme: { background: string; foreground: string };
  ref: Ref<TerminalSurface>;
  onResize: (event: { nativeEvent: GridMetrics }) => void;
  onTextSelection: (event: { nativeEvent: { text: string } }) => void;
}>("ExpoLibghostty");

const theme = { background: "#151a22", foreground: "#e7edf5" };
const initialViewport = { width: 160, height: 96 };
const statusLabels = {
  connecting: "正在打开只读终端…",
  observing: "只读",
  disconnected: "连接已断开。",
  unavailable: "终端链接已失效。",
  failed: "无法打开终端，请检查连接后重试。",
};

function fitsGrid(metrics: GridMetrics | undefined, grid: TerminalGrid) {
  return metrics?.cols === grid.cols && metrics.rows === grid.rows;
}

function viewportSize(grid: TerminalGrid, metrics: GridMetrics) {
  // 额外留半个物理像素的舍入余量，保证最后一列和最后一行完整。
  const width = grid.cols * metrics.cellWidth + metrics.pixel / 2;
  const height = grid.rows * metrics.cellHeight + metrics.pixel / 2;
  if (
    width / metrics.pixel > 8192 ||
    height / metrics.pixel > 8192 ||
    (width * height) / (metrics.pixel * metrics.pixel) > 40_000_000
  ) {
    throw new Error("终端尺寸超出设备的渲染范围。");
  }
  return { width, height };
}

export function TerminalObserver({
  link,
  onPairingRequired,
  onRetry,
}: {
  link: TerminalLink;
  onPairingRequired: () => void;
  onRetry: () => void;
}) {
  const terminal = useRef<TerminalSurface>(null);
  const metrics = useRef<GridMetrics | undefined>(undefined);
  const waiting = useRef<((metrics: GridMetrics) => void) | undefined>(
    undefined,
  );
  const [ready, setReady] = useState(false);
  const [viewport, setViewport] = useState(initialViewport);
  const [status, setStatus] = useState<keyof typeof statusLabels>("connecting");
  const [scrollHistory, setScrollHistory] = useState(false);
  const failed = status !== "connecting" && status !== "observing";
  const [screenText, setScreenText] = useState<string>();
  const pairingRequired = useEffectEvent(onPairingRequired);
  const readingText = !failed && screenText !== undefined;

  useEffect(() => {
    if (!readingText) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      setScreenText(undefined);
      return true;
    });
    return () => back.remove();
  }, [readingText]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    const { signal } = controller;

    async function resize(grid: TerminalGrid) {
      const current = metrics.current;
      if (!current) throw new Error("终端视图尚未就绪。");
      if (fitsGrid(current, grid)) return;
      const size = viewportSize(grid, current);
      await new Promise<void>((resolve, reject) => {
        if (signal.aborted) throw new Error("终端连接已关闭。");
        const done = (error?: Error) => {
          clearTimeout(timeout);
          signal.removeEventListener("abort", abort);
          waiting.current = undefined;
          if (error) reject(error);
          else resolve();
        };
        const abort = () => done(new Error("终端连接已关闭。"));
        const timeout = setTimeout(
          () => done(new Error("设备无法显示当前终端尺寸。")),
          5000,
        );
        signal.addEventListener("abort", abort, { once: true });
        waiting.current = (next) => {
          if (fitsGrid(next, grid)) done();
        };
        setViewport(size);
      });
    }

    async function connect() {
      try {
        let sized = false;
        for await (const event of observeTerminal(link, signal)) {
          if (signal.aborted) return;
          if (event.kind === "resize") {
            await resize(event);
            sized = true;
          } else if (event.kind === "data") {
            if (!sized) throw new Error("环境尚未发送终端尺寸。");
            const surface = terminal.current;
            if (!surface) return;
            // 保持字节顺序，单次跨桥写入最多 48 KiB。
            for (let offset = 0; offset < event.data.length; offset += 65536) {
              if (signal.aborted) return;
              await surface.write(event.data.slice(offset, offset + 65536));
            }
            setStatus("observing");
          }
        }
        if (signal.aborted) return;
        setStatus("disconnected");
      } catch (cause) {
        if (signal.aborted) return;
        if (cause instanceof EnvironmentError && cause.status === 401) {
          pairingRequired();
          return;
        }
        setStatus(
          cause instanceof EnvironmentError && cause.status === 404
            ? "unavailable"
            : "failed",
        );
      } finally {
        controller.abort();
      }
    }

    void connect();
    return () => controller.abort();
  }, [link, ready]);

  async function readScreen() {
    try {
      const screen = await terminal.current?.viewportText();
      if (screen !== undefined) setScreenText(screen);
    } catch {
      setScreenText("暂时无法读取屏幕文字。");
    }
  }

  return (
    <View style={styles.observer}>
      <View
        style={styles.observer}
        accessibilityElementsHidden={readingText}
        importantForAccessibility={readingText ? "no-hide-descendants" : "auto"}
      >
        <View style={styles.toolbar}>
          <Text accessibilityRole="text" accessibilityLiveRegion="polite">
            {statusLabels[status]}
          </Text>
          {failed && <Button title="重新连接" onPress={onRetry} />}
          <Button
            title="读取屏幕文字"
            disabled={status !== "observing"}
            onPress={() => void readScreen()}
          />
          {status === "observing" && (
            <Button
              title={scrollHistory ? "平移当前画面" : "滚动终端历史"}
              onPress={() => setScrollHistory((current) => !current)}
            />
          )}
        </View>
        {!failed && (
          <ScrollView style={styles.viewport} horizontal nestedScrollEnabled>
            <ScrollView nestedScrollEnabled scrollEnabled={!scrollHistory}>
              <NativeTerminal
                readOnly
                fontSize={12}
                theme={theme}
                style={viewport}
                ref={terminal}
                onResize={({ nativeEvent }) => {
                  if (!(
                    nativeEvent.cellWidth > 0 &&
                    nativeEvent.cellHeight > 0 &&
                    nativeEvent.pixel > 0
                  ))
                    return;
                  metrics.current = nativeEvent;
                  waiting.current?.(nativeEvent);
                  setReady(true);
                }}
                onTextSelection={({ nativeEvent }) =>
                  setScreenText(nativeEvent.text)
                }
              />
            </ScrollView>
          </ScrollView>
        )}
      </View>
      {readingText && (
        <View
          style={[StyleSheet.absoluteFill, styles.textPanel]}
          accessibilityViewIsModal
        >
          <Button title="返回终端" onPress={() => setScreenText(undefined)} />
          <ScrollView contentContainerStyle={styles.textContent}>
            <Text selectable>{screenText || "屏幕没有文字。"}</Text>
          </ScrollView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  observer: { flex: 1, backgroundColor: "#f5f7fa" },
  toolbar: {
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
  },
  viewport: { backgroundColor: theme.background },
  textPanel: { backgroundColor: "#f5f7fa" },
  textContent: { padding: 16 },
});
