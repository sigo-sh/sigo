"""数据通道验收的输出程序：PTY 设为 raw（不做 \n→\r\n 等输出处理），等触发文件出现后把一段确定的字节
（全部 256 个字节值、UTF-8、SGR 转义，约 200 KB）先写进 `<payload>` 文件，再原样写到 stdout，前后带标记。
测试拿 `<payload>` 文件当 core 输出的独立来源，与数据通道收到的字节逐字节比较。

用法：emit-bytes.py <seed> <trigger> <payload>
"""

import os
import sys
import time
import tty


def main():
    seed, trigger, payload_path = int(sys.argv[1]), sys.argv[2], sys.argv[3]
    tty.setraw(0)
    os.write(1, b"ready\r\n")
    while not os.path.exists(trigger):
        time.sleep(0.02)
    payload = bytes(range(256)) * 4 + b"".join(
        f"seed{seed}-中文\x1b[3{seed % 8}m{i:05d}\x1b[0m\r\n".encode() for i in range(8000)
    )
    with open(payload_path, "wb") as file:
        file.write(payload)
    data = b"<<BEGIN>>" + payload + b"<<END>>"
    while data:
        data = data[os.write(1, data):]
    while True:
        time.sleep(60)


main()
