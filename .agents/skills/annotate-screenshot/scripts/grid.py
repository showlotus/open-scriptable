import argparse
import os
import sys

from PIL import Image, ImageDraw

sys.dont_write_bytecode = True

from annotate import load_font

MARGIN = 36


def main():
    parser = argparse.ArgumentParser(description="生成带坐标网格的辅助图，用于读取像素坐标或放大检查成图")
    parser.add_argument("image")
    parser.add_argument("--out")
    parser.add_argument("--crop", nargs=4, type=int, metavar=("X0", "Y0", "X1", "Y1"))
    parser.add_argument("--step", type=int, help="网格间距，默认整图 50、裁剪 10")
    parser.add_argument("--zoom", type=int, help="放大倍数，默认裁剪 4 倍、整图 1 倍")
    parser.add_argument("--no-grid", action="store_true", help="只裁剪放大不画网格，用于检查成图")
    parser.add_argument("--nearest", action="store_true", help="最近邻放大，逐像素检查边缘")
    args = parser.parse_args()

    img = Image.open(args.image).convert("RGB")
    box = tuple(args.crop) if args.crop else (0, 0, img.width, img.height)
    step = args.step or (10 if args.crop else 50)
    zoom = args.zoom or (4 if args.crop else 1)
    x0, y0, x1, y1 = box
    view = img.crop(box)
    if zoom != 1:
        view = view.resize((view.width * zoom, view.height * zoom), Image.NEAREST if args.nearest else Image.LANCZOS)

    if not args.no_grid:
        font = load_font(14)
        canvas = Image.new("RGB", (view.width + MARGIN, view.height + MARGIN), (255, 255, 255))
        canvas.paste(view, (MARGIN, MARGIN))
        d = ImageDraw.Draw(canvas)
        for x in range(-(-x0 // step) * step, x1 + 1, step):
            px = MARGIN + (x - x0) * zoom
            d.line([(px, MARGIN), (px, MARGIN + view.height)], fill=(0, 255, 0), width=1)
            d.text((px - 10, 8), str(x), fill=(0, 0, 0), font=font)
        for y in range(-(-y0 // step) * step, y1 + 1, step):
            py = MARGIN + (y - y0) * zoom
            d.line([(MARGIN, py), (MARGIN + view.width, py)], fill=(0, 255, 0), width=1)
            d.text((2, py - 8), str(y), fill=(0, 0, 0), font=font)
        view = canvas

    out = args.out or f"{os.path.splitext(os.path.basename(args.image))[0]}_grid.png"
    view.save(out)
    print("saved", out, view.size)


if __name__ == "__main__":
    main()
