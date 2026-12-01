import argparse
import functools
import glob
import json
import math
import os
import re
import sys

from PIL import Image, ImageDraw, ImageFont

SCALE = 4
REF_HEIGHT = 884

_COLORS = frozenset({"accent", "label_bg", "label_fg", "title_bg", "title_fg"})


class ScaledStyle(dict):
    k = 1.0

    def __getitem__(self, name):
        value = super().__getitem__(name)
        if name in _COLORS:
            return value
        if isinstance(value, tuple):
            return tuple(round(v * self.k) for v in value)
        return round(value * self.k)


STYLE = ScaledStyle({
    "accent": (255, 59, 48),
    "arrow_width": 6,
    "arrow_head_len": 20,
    "arrow_head_w": 15,
    "box_width": 5,
    "box_radius": 16,
    "underline_thickness": 5,
    "badge_diameter": 44,
    "badge_font_size": 24,
    "anchor_diameter": 14,
    "label_font_size": 24,
    "label_sizes": (24, 22),
    "label_line_height": 31,
    "label_bg": (0, 0, 0, 153),
    "label_fg": (255, 255, 255),
    "label_radius": 8,
    "label_padding": 16,
    "edge_margin": 16,
    "min_label_gap": 16,
    "min_arrow_length": 36,
    "arrow_gap_range": (4, 10),
    "title_font_size": 34,
    "title_sizes": (34, 32, 30, 28, 26),
    "title_line_height": 44,
    "title_padding_v": 24,
    "title_bg": (28, 28, 30),
    "title_fg": (255, 255, 255),
    "title_padding": 28,
    "title_bar_width": 6,
    "title_bar_radius": 3,
    "title_bar_inset": 2,
    "title_gap": 24,
})

_CJK = r"\u2e80-\u9fff\u3000-\u303f\uff00-\uffef\uf900-\ufaff"
_TOKEN = re.compile(rf"[^\s{_CJK}]+|\s+|[^\s]")
_OPENING = set("（「『【《“‘(")
_CLOSING = set("，。、；：？！）」』】》”’…—,.!?;:)%")
_measure = ImageDraw.Draw(Image.new("L", (1, 1)))


@functools.lru_cache(maxsize=None)
def load_font(size):
    paths = sorted(glob.glob("/System/Library/AssetsV2/com_apple_MobileAsset_Font*/*/AssetData/PingFang.ttc"))
    if paths:
        return ImageFont.truetype(paths[0], size, index=11)
    return ImageFont.truetype("/System/Library/Fonts/STHeiti Medium.ttc", size, index=1)


def font_at(size):
    return load_font(size * SCALE)


def text_width(text, font):
    return _measure.textbbox((0, 0), text, font=font, anchor="la")[2] / SCALE


def tokenize(text):
    tokens = []
    for tok in _TOKEN.findall(text):
        if tokens and (tok in _CLOSING or tokens[-1][-1] in _OPENING):
            tokens[-1] += tok
        else:
            tokens.append(tok)
    return tokens


def wrap_text(text, font, max_width):
    lines, cur = [], ""
    for tok in tokenize(text):
        if not cur and tok.isspace():
            continue
        if cur and text_width(cur + tok, font) > max_width:
            lines.append(cur.rstrip())
            cur = "" if tok.isspace() else tok
        else:
            cur += tok
    if cur.strip():
        lines.append(cur.rstrip())
    return lines


def fit_text(text, max_width, sizes):
    for size in sizes:
        font = font_at(size)
        lines = wrap_text(text, font, max_width)
        if all(text_width(line, font) <= max_width for line in lines):
            return size, lines
    raise SystemExit(f"❌ 文案放不下（已尝试字号 {sizes[0]} 到 {sizes[-1]}），请缩短文案：{text}")


def new_layer(size):
    return Image.new("RGBA", (size[0] * SCALE, (size[1]) * SCALE), (0, 0, 0, 0))


def finish_layer(img):
    return img.convert("RGBa").resize((img.width // SCALE, img.height // SCALE), Image.LANCZOS).convert("RGBA")


def color(name):
    return STYLE[name]


def draw_box(d, xy, radius, fill, width):
    d.rounded_rectangle([v * SCALE for v in xy], radius=radius * SCALE, outline=fill, width=width * SCALE)


def draw_underline(d, x0, x1, y, fill):
    t = STYLE["underline_thickness"] * SCALE
    d.rounded_rectangle([x0 * SCALE, y * SCALE, x1 * SCALE, y * SCALE + t], radius=t / 2, fill=fill)


def draw_arrow(d, start, end, fill):
    width = STYLE["arrow_width"] * SCALE
    head_len, head_w = STYLE["arrow_head_len"] * SCALE, STYLE["arrow_head_w"] * SCALE
    sx, sy = start[0] * SCALE, start[1] * SCALE
    ex, ey = end[0] * SCALE, end[1] * SCALE
    dx, dy = ex - sx, ey - sy
    length = math.hypot(dx, dy)
    ux, uy = dx / length, dy / length
    px, py = -uy, ux
    bx, by = ex - ux * head_len, ey - uy * head_len
    r = width / 2
    d.line([(sx, sy), (bx + ux * r, by + uy * r)], fill=fill, width=width)
    d.ellipse([sx - r, sy - r, sx + r, sy + r], fill=fill)
    d.polygon([(ex, ey), (bx + px * head_w, by + py * head_w), (bx - px * head_w, by - py * head_w)], fill=fill)


def draw_badge(d, center, number):
    r = STYLE["badge_diameter"] * SCALE / 2
    cx, cy = center[0] * SCALE, center[1] * SCALE
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=color("accent"))
    d.text((cx, cy), str(number), font=font_at(STYLE["badge_font_size"]), fill=(255, 255, 255), anchor="mm")


def line_height(size, base_size, base_height):
    return round(size * base_height / base_size)


def fit_label(text, max_width):
    pad = STYLE["label_padding"]
    size, lines = fit_text(text, max_width - 2 * pad, STYLE["label_sizes"])
    font = font_at(size)
    line_h = line_height(size, STYLE["label_font_size"], STYLE["label_line_height"])
    w = math.ceil(max(text_width(t, font) for t in lines)) + 2 * pad
    return {"font": font, "lines": lines, "line_h": line_h, "w": w, "h": line_h * len(lines) + 2 * pad}


def draw_label(d, top_left, fitted, number, arrow_x, show_badge, has_arrow):
    pad = STYLE["label_padding"]
    x0, y0 = top_left
    d.rounded_rectangle([x0 * SCALE, y0 * SCALE, (x0 + fitted["w"]) * SCALE, (y0 + fitted["h"]) * SCALE], radius=STYLE["label_radius"] * SCALE, fill=STYLE["label_bg"])
    for i, t in enumerate(fitted["lines"]):
        d.text(((x0 + pad) * SCALE, (y0 + pad + i * fitted["line_h"]) * SCALE), t, font=fitted["font"], fill=STYLE["label_fg"], anchor="la")
    if show_badge:
        draw_badge(d, (arrow_x, y0 - STYLE["badge_diameter"] / 2), number)
    elif has_arrow:
        r = STYLE["anchor_diameter"] * SCALE / 2
        cx, cy = arrow_x * SCALE, y0 * SCALE
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=color("accent"))


def title_layout(width, text):
    pad = STYLE["title_padding"]
    size, lines = fit_text(text, width - 2 * pad - STYLE["title_gap"], STYLE["title_sizes"])
    line_h = line_height(size, STYLE["title_font_size"], STYLE["title_line_height"])
    return {"size": size, "lines": lines, "line_h": line_h, "h": 2 * STYLE["title_padding_v"] + line_h * len(lines)}


def draw_title(d, width, layout):
    pad = STYLE["title_padding"]
    lines, line_h, height = layout["lines"], layout["line_h"], layout["h"]
    block_h = line_h * len(lines)
    top = (height - block_h) / 2
    inset = STYLE["title_bar_inset"]
    d.rounded_rectangle([pad * SCALE, (top + inset) * SCALE, (pad + STYLE["title_bar_width"]) * SCALE, (top + block_h - inset) * SCALE], radius=STYLE["title_bar_radius"] * SCALE, fill=color("accent"))
    for i, t in enumerate(lines):
        d.text(((pad + STYLE["title_gap"]) * SCALE, (top + (i + 0.5) * line_h) * SCALE), t, font=font_at(layout["size"]), fill=STYLE["title_fg"], anchor="lm")


def validate_layout(w, h, spec, labels, show_badge):
    margin = STYLE["edge_margin"]
    badge_h = STYLE["badge_diameter"] if show_badge else 0
    dot_r = (STYLE["badge_diameter"] if show_badge else STYLE["anchor_diameter"]) / 2
    inset = STYLE["label_radius"] + dot_r
    min_gap, max_gap = STYLE["arrow_gap_range"]

    targets = [
        (u["x0"], u["x1"], u["y"] + STYLE["underline_thickness"])
        for u in spec.get("underlines", [])
    ] + [
        (b["xy"][0], b["xy"][2], b["xy"][3])
        for b in spec.get("boxes", [])
    ]

    for idx, (number, fitted, top_left, arrow_x, target_y) in enumerate(labels):
        x0, y0 = top_left
        x1, y1 = x0 + fitted["w"], y0 + fitted["h"]
        min_edge = min(x0, w - x1, y0 - badge_h, h - y1)
        if min_edge < margin:
            print(f"⚠️ 标签 {number} 距图片边缘仅 {min_edge:.0f}px（要求 ≥ {margin}px）", file=sys.stderr)

        if target_y is not None:
            if arrow_x < x0 + inset or arrow_x > x1 - inset:
                print(f"⚠️ 标签 {number} 的 arrow_x={arrow_x:.0f} 过于靠近或超出标签顶边安全区", file=sys.stderr)
            arrow_len = y0 - badge_h - target_y
            if arrow_len < STYLE["min_arrow_length"]:
                print(f"⚠️ 标签 {number} 距离目标仅 {arrow_len:.0f}px（要求 ≥ {STYLE['min_arrow_length']}px），建议缩短文案", file=sys.stderr)
            above = [target_y - bot for tx0, tx1, bot in targets if tx0 <= arrow_x <= tx1 and target_y - bot >= -STYLE["underline_thickness"]]
            if above:
                tip_gap = min(above)
                if tip_gap < min_gap:
                    print(f"⚠️ 标签 {number} 箭头尖端距目标仅 {tip_gap:.0f}px（建议 {min_gap}–{max_gap}px）", file=sys.stderr)
                elif max_gap < tip_gap <= round(30 * STYLE.k):
                    print(f"⚠️ 标签 {number} 箭头尖端距目标 {tip_gap:.0f}px，偏远（建议 {min_gap}–{max_gap}px）", file=sys.stderr)

        for other_num, other_fit, other_tl, _, _ in labels[idx + 1:]:
            ox0, oy0 = other_tl
            ox1, oy1 = ox0 + other_fit["w"], oy0 + other_fit["h"]
            dx = max(ox0 - x1, x0 - ox1)
            dy = max(oy0 - y1, y0 - oy1)
            if dx < STYLE["min_label_gap"] and dy < STYLE["min_label_gap"]:
                print(f"⚠️ 标签 {number} 与标签 {other_num} 间距不足 {STYLE['min_label_gap']}px", file=sys.stderr)


def render(spec, title):
    src = Image.open(spec["image"]).convert("RGBA")
    w, h = src.size
    STYLE.k = h / REF_HEIGHT

    layout = title_layout(w, title)
    title_img = new_layer((w, layout["h"]))
    draw_title(ImageDraw.Draw(title_img), w, layout)
    banner = Image.new("RGBA", (w, layout["h"]), STYLE["title_bg"] + (255,))
    banner = Image.alpha_composite(banner, finish_layer(title_img))

    body_img = new_layer((w, h))
    d = ImageDraw.Draw(body_img)
    for item in spec.get("underlines", []):
        draw_underline(d, item["x0"], item["x1"], item["y"], color("accent"))
    for item in spec.get("boxes", []):
        draw_box(d, item["xy"], item.get("radius", STYLE["box_radius"]), color("accent"), STYLE["box_width"])

    labels = []
    for item in spec.get("labels", []):
        fitted = fit_label(item["text"], item["max_width"])
        x = item["x"] if item["align"] == "left" else item["x"] - fitted["w"]
        top_left = (x, item["bottom"] - fitted["h"])
        labels.append((item["number"], fitted, top_left, item.get("arrow_x", x + fitted["w"] / 2), item.get("target_y")))

    show_badge = len(labels) > 1
    badge_h = STYLE["badge_diameter"] if show_badge else 0
    validate_layout(w, h, spec, labels, show_badge)

    for number, _, top_left, arrow_x, target_y in labels:
        if target_y is None:
            continue
        draw_arrow(d, (arrow_x, top_left[1] - badge_h / 2), (arrow_x, target_y), color("accent"))
    for number, fitted, top_left, arrow_x, target_y in labels:
        draw_label(d, top_left, fitted, number, arrow_x, show_badge, target_y is not None)
    body = Image.alpha_composite(src, finish_layer(body_img))

    out = Image.new("RGB", (w, h + layout["h"]))
    out.paste(banner.convert("RGB"), (0, 0))
    out.paste(body.convert("RGB"), (0, layout["h"]))
    base, _ = os.path.splitext(spec["image"])
    output = spec.get("output") or f"{base}.annotated.png"
    out.save(output)
    print(f"saved {output}", out.size)


def main():
    parser = argparse.ArgumentParser(description="按标注清单给底图加标注")
    parser.add_argument("spec", nargs="?", default="spec.json", help="标注清单路径")
    parser.add_argument("--title", help="覆盖清单里的标题")
    args = parser.parse_args()
    with open(args.spec, encoding="utf-8") as f:
        spec = json.load(f)
    render(spec, args.title or spec["title"])


if __name__ == "__main__":
    main()
