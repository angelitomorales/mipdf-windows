#!/usr/bin/env python3
"""Generate crisp MiPDF desktop icon in PNG (512x512) and multi-size Windows ICO."""

import os
from PIL import Image, ImageDraw, ImageFont

ASSETS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets")
os.makedirs(ASSETS_DIR, exist_ok=True)


def create_icon(size: int = 1024) -> Image.Image:
    # Draw at 1024x1024 for clean Lanczos downsampling
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    margin = int(size * 0.06)
    radius = int(size * 0.22)
    x0, y0, x1, y1 = margin, margin, size - margin, size - margin

    # Create smooth vertical crimson gradient for background squircle
    grad = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    grad_draw = ImageDraw.Draw(grad)
    top_rgb = (238, 66, 56)      # #EE4238
    bot_rgb = (196, 28, 28)      # #C41C1C
    for y in range(y0, y1 + 1):
        t = (y - y0) / max(1, (y1 - y0))
        r = int(top_rgb[0] + (bot_rgb[0] - top_rgb[0]) * t)
        g = int(top_rgb[1] + (bot_rgb[1] - top_rgb[1]) * t)
        b = int(top_rgb[2] + (bot_rgb[2] - top_rgb[2]) * t)
        grad_draw.line([(x0, y), (x1, y)], fill=(r, g, b, 255))

    mask = Image.new("L", (size, size), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=255)
    img.paste(grad, (0, 0), mask)

    # Subtle inner top highlight
    highlight = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    h_draw = ImageDraw.Draw(highlight)
    h_draw.rounded_rectangle(
        [x0 + 6, y0 + 6, x1 - 6, y1 - 6],
        radius=radius - 6,
        outline=(255, 255, 255, 55),
        width=max(4, int(size * 0.008)),
    )
    img = Image.alpha_composite(img, highlight)
    draw = ImageDraw.Draw(img)

    # Document sheet coordinates
    doc_l = int(size * 0.25)
    doc_r = int(size * 0.75)
    doc_t = int(size * 0.19)
    doc_b = int(size * 0.81)
    fold = int(size * 0.15)
    doc_rad = int(size * 0.045)

    # Soft drop shadow under sheet
    shadow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    s_draw = ImageDraw.Draw(shadow)
    off = int(size * 0.025)
    s_poly = [
        (doc_l + off, doc_t + off),
        (doc_r - fold + off, doc_t + off),
        (doc_r + off, doc_t + fold + off),
        (doc_r + off, doc_b + off),
        (doc_l + off, doc_b + off),
    ]
    s_draw.polygon(s_poly, fill=(110, 10, 10, 70))
    img = Image.alpha_composite(img, shadow)
    draw = ImageDraw.Draw(img)

    # White document page with dog-ear corner
    page_poly = [
        (doc_l, doc_t),
        (doc_r - fold, doc_t),
        (doc_r, doc_t + fold),
        (doc_r, doc_b),
        (doc_l, doc_b),
    ]
    draw.polygon(page_poly, fill=(255, 255, 255, 255))

    # Folded corner triangle
    fold_poly = [
        (doc_r - fold, doc_t),
        (doc_r, doc_t + fold),
        (doc_r - fold, doc_t + fold),
    ]
    draw.polygon(fold_poly, fill=(246, 214, 212, 255))

    # Red badge pill across middle of sheet
    badge_l = int(size * 0.20)
    badge_r = int(size * 0.80)
    badge_t = int(size * 0.45)
    badge_b = int(size * 0.67)
    badge_rad = int(size * 0.045)
    draw.rounded_rectangle(
        [badge_l, badge_t, badge_r, badge_b],
        radius=badge_rad,
        fill=(185, 22, 22, 255),
    )

    # Minimal document lines above badge
    line_color = (226, 226, 232, 255)
    lh = int(size * 0.026)
    draw.rounded_rectangle(
        [int(size * 0.31), int(size * 0.28), int(size * 0.56), int(size * 0.28) + lh],
        radius=lh // 2,
        fill=line_color,
    )
    draw.rounded_rectangle(
        [int(size * 0.31), int(size * 0.345), int(size * 0.67), int(size * 0.345) + lh],
        radius=lh // 2,
        fill=line_color,
    )
    # Line below badge
    draw.rounded_rectangle(
        [int(size * 0.31), int(size * 0.725), int(size * 0.62), int(size * 0.725) + lh],
        radius=lh // 2,
        fill=line_color,
    )

    # Crisp geometric "PDF" text inside badge
    font_paths = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
    ]
    font = None
    font_size = int(size * 0.145)
    for fp in font_paths:
        if os.path.exists(fp):
            font = ImageFont.truetype(fp, font_size)
            break
    if font is None:
        font = ImageFont.load_default()

    text = "PDF"
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    tx = (badge_l + badge_r - tw) / 2 - bbox[0]
    ty = (badge_t + badge_b - th) / 2 - bbox[1]
    draw.text((tx, ty), text, fill=(255, 255, 255, 255), font=font)

    return img


def main():
    master = create_icon(1024)
    png_512 = master.resize((512, 512), Image.Resampling.LANCZOS)
    png_path = os.path.join(ASSETS_DIR, "icon.png")
    png_512.save(png_path, format="PNG")

    ico_path = os.path.join(ASSETS_DIR, "icon.ico")
    master.save(
        ico_path,
        format="ICO",
        sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
    )
    print(f"Generated:\n  {png_path}\n  {ico_path}")


if __name__ == "__main__":
    main()
