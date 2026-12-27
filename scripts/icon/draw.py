"""Draw the LLM Aggregator icon: the family owl holding an open book, purple background.

    pip install pillow numpy
    npm run build:icons          (python scripts/icon/draw.py)

owl-cut.png is the LucidDream owl painting without its background, copied from
athena-lab/scripts/icon. Text on the book's pages turns into a small network
that rises to a four-pointed AI spark.

Writes, under public/icons/:
  llm-aggregator.png    1024 px tile with macOS margins (Dock in dev, tray, Linux, window)
  llm-aggregator.icns   macOS package
  llm-aggregator.ico    Windows package, 16 to 256 px
and public/favicon.png.

Sizes up to 48 px use a simplified drawing without the page text and network.
"""
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parent.parent / "public"

K = 2                 # work pixels per design unit
S = 1024 * K          # the design is laid out on a 1024 unit square
SMALL = 48            # up to this size the simplified drawing is used

BG_TOP, BG_BOT, BG_GLOW = (122, 52, 190), (44, 12, 88), (206, 130, 255)
PAGE, PAGE_SHADE, INK = (250, 242, 224), (176, 150, 178), (84, 84, 150)
COVER, COVER_EDGE = (74, 20, 92), (240, 178, 84)
GOLD, GOLD_CORE = (255, 190, 70), (255, 250, 225)
OUTLINE = (42, 36, 120)


def scaled(points):
    return [(x * K, y * K) for x, y in points]


def bezier(p0, p1, p2, p3, n=60):
    out = []
    for i in range(n + 1):
        t = i / n
        a, b, c, d = (1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3
        out.append((a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
                    a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]))
    return out


def polygon_mask(points):
    m = Image.new("L", (S, S), 0)
    ImageDraw.Draw(m).polygon(scaled(points), fill=255)
    return m.filter(ImageFilter.GaussianBlur(K * .5))


def blur(img, radius):
    """Wide blurs are done at quarter size; the result looks the same."""
    small = img.resize((img.width // 4, img.height // 4), Image.BILINEAR)
    return small.filter(ImageFilter.GaussianBlur(radius * K / 4)).resize(img.size, Image.BICUBIC)


def background():
    t = np.linspace(0, 1, S)[:, None, None]
    grad = np.array(BG_TOP) * (1 - t) + np.array(BG_BOT) * t
    bg = Image.fromarray(np.broadcast_to(grad, (S, S, 3)).astype(np.uint8))
    glow = Image.new("L", (S, S), 0)
    ImageDraw.Draw(glow).ellipse([150 * K, 40 * K, 874 * K, 720 * K], fill=165)
    bg.paste(BG_GLOW, (0, 0, S, S), blur(glow, 110))
    return bg.convert("RGBA")


def load_owl():
    owl = Image.open(HERE / "owl-cut.png").convert("RGBA")
    owl = owl.crop((0, 0, owl.width, owl.height - 6))  # drop the paper's shadow line
    # The photo cuts the left ear off flat; give it a feathered tip like the right one.
    keep = Image.new("L", owl.size, 255)
    ImageDraw.Draw(keep).polygon(
        [(47, -1), (74, 13), (92, 10), (112, 27), (133, 20), (150, 38), (170, 28),
         (184, 40), (203, 32), (216, 44), (236, -1)], fill=0)
    owl.putalpha(ImageChops.multiply(owl.getchannel("A"), keep.filter(ImageFilter.GaussianBlur(.8))))
    return owl


def place_owl(art, owl, scale, x, y):
    o = owl.resize((int(owl.width * scale * K), int(owl.height * scale * K)), Image.LANCZOS)
    layer = Image.new("RGBA", (S, S))
    layer.paste(o, (int(x * K), int(y * K)))
    shadow = blur(layer.getchannel("A"), 14).point(lambda v: v * 120 // 255)
    art.paste((30, 6, 70, 255), (0, 0, S, S), shadow)
    art.alpha_composite(layer)


# The book, left half; the right half is its mirror image.
SPINE = 512


def edge(y_spine, y_hump, y_out, x_out):
    return bezier((SPINE, y_spine), (430, y_hump), (250, y_hump - 12), (x_out, y_out))


TOP = edge(712, 612, 668, 158)
BOTTOM = edge(908, 806, 862, 136)


def on_page(u, v):
    """Point on the left page: u from spine to outer edge, v from top to bottom."""
    i = min(len(TOP) - 1, max(0, round(u * (len(TOP) - 1))))
    (x0, y0), (x1, y1) = TOP[i], BOTTOM[i]
    return x0 + (x1 - x0) * v, y0 + (y1 - y0) * v


def mirror(points):
    return [(2 * SPINE - x, y) for x, y in points]


def paint_grain(seed):
    """Brush-like grain so the book sits with the painted owl."""
    noise = np.random.default_rng(seed).normal(128, 46, (S // 8, S // 48))
    img = Image.fromarray(noise.clip(0, 255).astype(np.uint8)).resize((S, S), Image.BICUBIC)
    return np.asarray(img, np.float32)[..., None] / 128 - 1


def draw_book(art, detail):
    page = TOP + BOTTOM[::-1]
    lower = [(x, y + 24) for x, y in BOTTOM]
    cover = ([(SPINE, 730), (138, 690), (110, 900)]
             + [(x - 26 * i / 60, y + 14) for i, (x, y) in reversed(list(enumerate(lower)))])
    both = polygon_mask(cover + mirror(cover)[::-1])
    art.paste((20, 0, 50, 255), (0, 0, S, S), blur(ImageChops.offset(both, 0, 12 * K), 16).point(lambda v: v * 170 // 255))
    art.paste(COVER, (0, 0, S, S), both)
    d = ImageDraw.Draw(art)
    rim = [(x - 26 * i / 60, y + 14) for i, (x, y) in enumerate(lower)] + [(138, 690)]
    for r in (rim, mirror(rim)):
        d.line(scaled(r), fill=COVER_EDGE, width=6 * K, joint="curve")

    grain = paint_grain(3)
    # distance from the spine shades the pages into the gutter
    xs = np.abs(np.linspace(0, 1024, S) - SPINE)[None, :, None]
    shade = np.clip(1 - xs / 120, 0, 1) ** 1.5 * .85 + np.clip((xs - 330) / 160, 0, 1) * .25
    colour = np.array(PAGE) * (1 - shade) + np.array(PAGE_SHADE) * shade
    paper = Image.fromarray((colour + grain * 16).clip(0, 255).astype(np.uint8))
    block = BOTTOM + lower[::-1]
    for side in (lambda p: p, mirror):
        art.paste((214, 196, 196), (0, 0, S, S), polygon_mask(side(block)))
        for k in (6, 12, 18) if detail else ():
            d.line(scaled(side([(x, y + k) for x, y in BOTTOM])), fill=(150, 124, 160), width=K + 1)
        art.paste(paper, (0, 0), polygon_mask(side(page)))
        d.line(scaled(side(page + page[:1])), fill=OUTLINE, width=(4 if detail else 7) * K, joint="curve")

    if detail:
        rng = random.Random(5)
        for side in (lambda p: p, mirror):
            for v in (.2, .38, .56, .74):
                start, end = .4 + rng.uniform(-.04, .04), .86 - rng.uniform(0, .1)
                line = [on_page(start + (end - start) * i / 30, v) for i in range(31)]
                d.line(scaled(side(line)), fill=INK, width=9 * K, joint="curve")


def spark_shape(cx, cy, r, pinch=.13):
    pts = []
    for q in range(4):
        a, b = q * math.pi / 2 - math.pi / 2, (q + 1) * math.pi / 2 - math.pi / 2
        p0 = (cx + r * math.cos(a), cy + r * math.sin(a))
        p3 = (cx + r * math.cos(b), cy + r * math.sin(b))
        c1 = (cx + r * pinch * math.cos(a), cy + r * pinch * math.sin(a))
        c2 = (cx + r * pinch * math.cos(b), cy + r * pinch * math.sin(b))
        pts += bezier(p0, c1, c2, p3, 30)
    return pts


def draw_ai(art, detail):
    """The spark, and on large sizes the network joining it to the page text."""
    cx, cy, r = (SPINE, 628, 74) if detail else (SPINE, 640, 120)
    links, nodes = [], []
    if detail:
        hub = (cx, cy)
        for side in (lambda p: p, mirror):
            a, b, c = side([on_page(.13, .28), on_page(.27, .2), on_page(.24, .56)])
            e = side([on_page(.36, .38)])[0]
            f = side([on_page(.36, .74)])[0]
            links += [(hub, a), (hub, b), (a, b), (a, c), (b, e), (c, e), (c, f)]
            nodes += [(a, 11), (b, 13), (c, 12), (e, 9), (f, 9)]
    light = Image.new("L", (S, S), 0)
    d = ImageDraw.Draw(light)
    d.polygon(scaled(spark_shape(cx, cy, r * 1.12, .3)), fill=255)
    for p, q in links:
        d.line(scaled([p, q]), fill=170, width=12 * K)
    glow = blur(light, 13).point(lambda v: min(255, int(v * 1.5)))
    art.paste((255, 150, 40, 255), (0, 0, S, S), glow)
    d = ImageDraw.Draw(art)
    for p, q in links:
        d.line(scaled([p, q]), fill=(196, 92, 20), width=5 * K)
    for (x, y), n in nodes:
        d.ellipse([(x - n) * K, (y - n) * K, (x + n) * K, (y + n) * K], fill=GOLD, outline=(150, 60, 20), width=3 * K)
    art.paste(GOLD, (0, 0, S, S), polygon_mask(spark_shape(cx, cy, r)))
    art.paste(GOLD_CORE, (0, 0, S, S), polygon_mask(spark_shape(cx, cy, r * .74)))


def textured(art, points, tex, centre, flip):
    """Fill a shape with a piece of the painting, with a soft shadow and the painting's blue outline."""
    layer = Image.new("RGB", (S, S), (70, 90, 170))
    layer.paste(tex, (int(centre[0] * K - tex.width / 2), int(centre[1] * K - tex.height / 2)))
    if flip:
        points, layer = mirror(points), layer.transpose(Image.FLIP_LEFT_RIGHT)
    mask = polygon_mask(points)
    art.paste((30, 10, 70, 255), (0, 0, S, S),
              blur(ImageChops.offset(mask, 0, 6 * K), 6).point(lambda v: v * 130 // 255))
    art.paste(layer, (0, 0), mask)
    ImageDraw.Draw(art).line(scaled(points + points[:1]), fill=OUTLINE, width=5 * K, joint="curve")


def draw_wings(art, owl):
    """Both wings, reaching from the shoulders around the outside of the book. Drawn behind it."""
    paint = owl.convert("RGB").crop((12, 470, 262, 715)).resize((400 * K, 460 * K), Image.LANCZOS)
    wing = (bezier((390, 670), (290, 510), (104, 580), (74, 740)) + bezier((74, 740), (52, 830), (60, 938), (140, 938))
            + bezier((140, 938), (210, 938), (270, 900), (330, 860)))
    for flip in (False, True):
        textured(art, wing, paint, (235, 740), flip)


def draw_wingtips(art, owl):
    """Feathers in the owl's own paint, curling from the wings over the book's outer edges."""
    paint = owl.convert("RGB").crop((110, 470, 262, 700))
    # root, tip, half width; drawn bottom to top so the upper feather overlaps
    feathers = [((84, 896), (252, 866), 25), ((72, 852), (274, 816), 27), ((76, 806), (256, 768), 27)]
    for flip in (False, True):
        for (x0, y0), (x1, y1), w in feathers:
            L = math.hypot(x1 - x0, y1 - y0)
            ux, uy = (x1 - x0) / L, (y1 - y0) / L
            up, down = [], []
            for i in range(81):
                t = i / 80
                # tapers to a rounded root and a rounded tip
                h = w * math.sqrt(max(0, 1 - t ** 5)) * math.sqrt(max(0, 1 - (1 - t) ** 4)) * (.8 + .2 * t)
                bend = -16 * math.sin(math.pi * t)
                x, y = x0 + ux * L * t - uy * bend, y0 + uy * L * t + ux * bend
                up.append((x + uy * h, y - ux * h))
                down.append((x - uy * h, y + ux * h))
            # lay the vertical brush strokes of the painted wing along the feather
            tex = paint.rotate(90, expand=True).resize((int(L * 1.25) * K, int(w * 4.4) * K), Image.LANCZOS)
            tex = tex.rotate(-math.degrees(math.atan2(uy, ux)), expand=True, resample=Image.BICUBIC)
            textured(art, up + down[::-1], tex, ((x0 + x1) / 2, (y0 + y1) / 2), flip)


def artwork(owl, detail):
    """Full-bleed square artwork."""
    art = background()
    if detail:
        place_owl(art, owl, 1.1, 104, 52)
    else:
        place_owl(art, owl, 1.24, 50, 10)
    draw_wings(art, owl)
    draw_book(art, detail)
    draw_wingtips(art, owl)
    draw_ai(art, detail)
    return art


def tile(art, size, inset, radius):
    """Rounded square with a transparent margin; inset and radius are in 1024 units."""
    big = 1024
    inner = big - 2 * inset
    face = art.resize((inner, inner), Image.LANCZOS)
    m = Image.new("L", (inner * 4, inner * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, inner * 4 - 1, inner * 4 - 1], radius * 4, fill=255)
    face.putalpha(m.resize((inner, inner), Image.LANCZOS))
    out = Image.new("RGBA", (big, big))
    if inset >= 50:
        sh = Image.new("L", (big, big), 0)
        sh.paste(face.getchannel("A").point(lambda v: v * 90 // 255), (inset, inset + 10))
        out.paste((0, 0, 0, 255), (0, 0, big, big), sh.filter(ImageFilter.GaussianBlur(14)))
    out.alpha_composite(face, (inset, inset))
    return out if size == big else out.resize((size, size), Image.LANCZOS)


def main():
    owl = load_owl()
    full, simple = artwork(owl, True), artwork(owl, False)

    def at(size, inset, radius):
        return tile(simple if size <= SMALL else full, size, inset, radius)

    icons = PUBLIC / "icons"
    mac = {n: at(n, 100, 185) for n in (1024, 512, 256, 128, 64, 32)}
    mac[1024].save(icons / "llm-aggregator.png")
    mac[1024].save(icons / "llm-aggregator.icns", append_images=[mac[n] for n in (512, 256, 128, 64, 32)])
    # Windows and the favicon use almost the whole square.
    win = [at(n, 24, 200) for n in (256, 128, 64, 48, 32, 24, 16)]
    win[0].save(icons / "llm-aggregator.ico", append_images=win[1:], sizes=[i.size for i in win])
    at(48, 24, 200).save(PUBLIC / "favicon.png")


if __name__ == "__main__":
    main()
