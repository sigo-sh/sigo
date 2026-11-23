"""读取指定业务 ROI 的逐帧像素，测原生触摸到首次可见变化与同期录像帧 hitch。"""
import argparse
import json
import statistics
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument("video")
parser.add_argument("calibration")
parser.add_argument("output")
parser.add_argument("--roi", default="1150,430,30,30")
parser.add_argument("--touch-index", type=int, default=0)
parser.add_argument("--label", default="backdrop")
args = parser.parse_args()
x, y, width, height = [int(part) for part in args.roi.split(",")]
video, calibration, output = args.video, args.calibration, args.output
clock = json.load(open(calibration))
frames = json.loads(subprocess.check_output([
    'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_frames',
    '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', video
]))['frames']
pixels = subprocess.check_output([
    'ffmpeg', '-v', 'fatal', '-i', video, '-vf', f'crop={width}:{height}:{x}:{y},scale=1:1',
    '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'
])
assert len(pixels) == len(frames)
touch = clock['touches'][args.touch_index]
start = touch['estimatedVideoPts']
samples = [{'pts': float(frame['best_effort_timestamp_time']), 'gray': pixels[index]}
           for index, frame in enumerate(frames)]
before = [sample for sample in samples if sample['pts'] < start][-1]
after = next(sample for sample in samples if sample['pts'] >= start and abs(sample['gray'] - before['gray']) >= 3)
window = [sample for sample in samples if start - .25 <= sample['pts'] <= start + 1]
intervals = [(right['pts'] - left['pts']) * 1000 for left, right in zip(window, window[1:])]
expected = statistics.median(interval for interval in intervals if interval > 0)
hitches = [interval for interval in intervals if interval > expected * 1.5]
report = {
    'status': 'partial simulator calibration', 'label': args.label, 'touch': touch,
    'roi': [x, y, width, height], 'before': before, 'firstVisibleChange': after,
    'touchToVisibleMs': (after['pts'] - start) * 1000,
    'clockMappingMaxResidualMs': clock['maxResidualMs'],
    'videoFrameWindow': {
        'expectedIntervalMs': expected,
        'maxIntervalMs': max(intervals),
        'hitchCount': len(hitches),
        'largestHitchMultiple': max([1, *[interval / expected for interval in hitches]]),
    },
    'samples': [sample for sample in samples if start - .5 <= sample['pts'] <= after['pts'] + .1],
    'limitation': '单个模拟器样本；ROI 需目视确认只有目标业务变化。录像 PTS hitch 也可能包含 simulator 录屏开销；3 灰阶门槛与时钟残差不代表真机统计置信区间。',
}
# 兼容 SIGLA-571 已保存的 backdrop 消费字段。
if args.label == 'backdrop':
    report['firstVisibleBackdrop'] = after
    report['touchToBackdropMs'] = report['touchToVisibleMs']
json.dump(report, open(output, 'w'), indent=2, ensure_ascii=False)
stdout_keys = ['touchToVisibleMs', 'clockMappingMaxResidualMs', 'videoFrameWindow']
if args.label == 'backdrop':
    stdout_keys.insert(0, 'touchToBackdropMs')
print(json.dumps({key: report[key] for key in stdout_keys}))
