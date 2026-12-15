"""Build a reusable BGRA curtain for native, host-independent chart reveals."""

import struct
from pathlib import Path


def build_reveal(fps: int = 24) -> bytes:
    frames = []
    # Firmware bicycle1 supports BGRA8888 (color mode 2), including alpha.
    # Transparent pixels expose the live chart underneath; opaque black hides it.
    for visible in range(0, 45, 2):
        data = bytearray()
        for _ in range(16):
            for count, alpha in ((visible, 0), (44 - visible, 255)):
                if count:
                    data.extend((count, 0, 0, 0, alpha))
        # Fully present mask (high nibble) and RLE pixels (low nibble).
        frames.append(struct.pack("<BHH", 0x11, 0, len(data)) + data)
    name = b"default\0"
    section_size = 12 + len(name)
    header = struct.pack(
        "<8sBBBBHHBxIIII",
        b"bicycle1",
        0,
        44,
        16,
        2,
        0,
        max(len(frame) - 5 for frame in frames),
        fps,
        section_size,
        sum(map(len, frames)),
        1,
        len(frames),
    )
    section = struct.pack("<III", 0, len(frames) - 1, len(header) + section_size) + name
    return header + section + b"".join(frames)


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1] / "device-apps"
    (root / "app.ntwrknrd.stocks/scripts/reveal.anim").write_bytes(build_reveal())
    for fps in (6, 24):
        (root / f"app.ntwrknrd.repro/scripts/reveal{fps}.anim").write_bytes(
            build_reveal(fps)
        )
