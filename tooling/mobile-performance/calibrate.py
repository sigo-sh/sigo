"""校准模拟器录像 PTS 与原生时钟；只报告实测漂移，不把色块当业务首帧。"""
import json
import statistics
import subprocess
import sys

video, trace, output = sys.argv[1:]
frames = json.loads(subprocess.check_output([
    "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_frames",
    "-show_entries", "frame=best_effort_timestamp_time", "-of", "json", video
]))["frames"]
pixels = subprocess.check_output([
    "ffmpeg", "-v", "fatal", "-i", video, "-vf", "crop=144:24:12:210",
    "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"
])
assert len(pixels) == 10368 * len(frames), "帧与像素数不同，拒绝校准"
flashes = []
previous = None
for index, item in enumerate(frames):
    cells = [pixels[index * 10368 + (12 * 144 + 12 + bit * 24) * 3:index * 10368 + (12 * 144 + 12 + bit * 24) * 3 + 3] for bit in range(6)]
    valid = all((g > 200 and r < 50) or (r > 200 and b > 200 and g < 50) for r, g, b in cells)
    sequence = sum((1 << bit) for bit, (r, g, b) in enumerate(cells) if r > 200) if valid else None
    if sequence is not None and sequence != previous:
        flashes.append({"pts": float(item["best_effort_timestamp_time"]), "sequence": sequence})
    previous = sequence
records = [json.loads(line) for line in open(trace)]
anchors = [row for row in records if row["kind"] == "calibration"]
assert len(flashes) >= 3, "至少需要三个独立编号锚点"
by_sequence = {anchor["sequence"]: anchor for anchor in anchors}
matched = []
for flash in flashes:
    anchor = by_sequence[flash["sequence"]]
    matched.append({**flash, **anchor, "offsetSeconds": anchor["targetSeconds"] - flash["pts"]})
offsets = [row["offsetSeconds"] for row in matched]
median = statistics.median(offsets)
report = {
    "status": "partial", "anchors": matched, "clockOffsetSeconds": median,
    "maxResidualMs": max(abs(offset - median) for offset in offsets) * 1000,
    "touches": [{**row, "estimatedVideoPts": row["nativeSeconds"] - median} for row in records if row["kind"] == "touch"],
    "limitation": "CADisplayLink target 不是实际呈现时间；残差只验证映射稳定性。业务首次可见变化须逐帧独立标注；本报告不产出触摸延迟通过结论。",
}
with open(output, "w") as file:
    json.dump(report, file, indent=2, ensure_ascii=False)
print(json.dumps({"anchors": len(matched), "maxResidualMs": report["maxResidualMs"], "touches": report["touches"]}))
