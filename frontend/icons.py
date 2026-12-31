"""Draws the icons of the site: `make icons`. A tower at noon, the same one at night.

A drawing of 32 pixels, enlarged without smoothing. The icon of a phone has 36, so that every
pixel of the drawing takes 5 of the 180 pixels of the screen.
"""

import zlib
from pathlib import Path

HERE = Path(__file__).parent
DAY = {
    "sky": ("#3f96d6", "#6db9e8", "#aedcf3", "#eef8f5"),
    "wall": "#f7fafa",
    "shade": "#bdd6dc",
    "lit": "#ffa91f",
    "dark": "#a9c8d4",
    "water": "#3d9cc0",
    "glint": "#d6f0f5",
}
NIGHT = {
    "sky": ("#0a1a17", "#14362e", "#7a4a25", "#d9822b"),
    "wall": "#0b1716",
    "shade": "#050b0a",
    "lit": "#ffc648",
    "dark": "#1d3a35",
    "water": "#07110f",
    "glint": "#b9842c",
}


def mix(start: str, end: str, share: float) -> str:
    pairs = zip(bytes.fromhex(start[1:]), bytes.fromhex(end[1:]), strict=True)
    return "#" + "".join(f"{int(a + (b - a) * share + 0.5):02x}" for a, b in pairs)


class Drawing:
    """`margin` pixels more on each side of the drawing of 32."""

    def __init__(self, margin: int) -> None:
        self.margin = margin
        self.size = 32 + 2 * margin
        self.rows = [["#000000"] * self.size for _ in range(self.size)]

    def rect(self, x: int, y: int, width: int, height: int, color: str) -> None:
        x, y = x + self.margin, y + self.margin
        for row in self.rows[max(0, y) : y + height]:
            for i in range(max(0, x), min(self.size, x + width)):
                row[i] = color

    def disc(self, x: int, y: int, radius: int, color: str) -> None:
        for j in range(-radius, radius + 1):
            half = int((radius * radius - j * j + radius * 0.7) ** 0.5)
            self.rect(x - half, y + j, 2 * half + 1, 1, color)

    def png(self, scale: int) -> bytes:
        colors = sorted({color for row in self.rows for color in row})
        lines = [bytes(colors.index(color) for color in row for _ in range(scale)) for row in self.rows]
        body = b"".join(b"\0" + line for line in lines for _ in range(scale))
        side = (self.size * scale).to_bytes(4)
        return b"\x89PNG\r\n\x1a\n" + b"".join(
            len(data).to_bytes(4) + kind + data + zlib.crc32(kind + data).to_bytes(4)
            for kind, data in (
                (b"IHDR", side + side + bytes([8, 3, 0, 0, 0])),
                (b"PLTE", bytes.fromhex("".join(color[1:] for color in colors))),
                (b"IDAT", zlib.compress(body, 9)),
                (b"IEND", b""),
            )
        )


def draw(night: bool, margin: int = 0) -> Drawing:
    drawing, look = Drawing(margin), NIGHT if night else DAY
    rect, sky, wide = drawing.rect, look["sky"], 32 + 2 * margin
    for y in range(-margin, 32 + margin):
        at = min(0.999, max(0, y / 27)) * (len(sky) - 1)
        rect(-margin, y, wide, 1, mix(sky[int(at)], sky[int(at) + 1], at % 1))
    if night:
        drawing.disc(25, 7, 3, "#f3e6b0")
    else:
        drawing.disc(25, 9, 3, "#ffffff")
        drawing.disc(29, 10, 2, "#ffffff")
        rect(21, 11, 11 + margin, 2, "#eaf5fb")
    rect(7, 6, 18, 21, look["wall"])
    rect(23, 7, 2, 20, look["shade"])
    for n in range(16):
        rect(8 + n % 4 * 4, 8 + n // 4 * 4, 2, 2, look["lit"] if n > 5 else look["dark"])
    rect(-margin, 27, wide, 5 + margin, look["water"])
    for i in range(4):
        rect(8 + i * 4 + i % 2, 28 + i % 2 * 2, 3, 1, look["glint"])
    return drawing


def main() -> None:
    icons = HERE / "src" / "icons"
    for name, night in (("day", False), ("night", True)):
        (icons / f"tab-{name}.png").write_bytes(draw(night).png(2))
        (icons / f"phone-{name}.png").write_bytes(draw(night, margin=2).png(5))
    (HERE / "public" / "icon-512.png").write_bytes(draw(night=False).png(16))


if __name__ == "__main__":
    main()
