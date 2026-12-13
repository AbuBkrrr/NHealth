# The owner's photo posters, made print-ready:
#  - the dummy QR codes are replaced with real sign-up QR codes (patient or provider),
#  - the drawn logo is replaced with the real N-Health logo (scripts/marketing/logo-png.cjs, for dark backgrounds),
#  - each poster is fitted on A5 at 300 dpi (no cropping or stretching) and printed two per A4 landscape sheet.
# Nothing else in the artwork is changed.
# Usage (repo root): python3 scripts/marketing/posters-photo.py   (needs Pillow, qrcode, Playwright; zxing-cpp to self-check)
import os, subprocess, tempfile
from PIL import Image, ImageDraw, ImageFilter
import qrcode

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
SRC = os.path.join(ROOT, 'marketing/posters/photo/source')
OUT = os.path.join(ROOT, 'marketing/posters/photo')
DPI = 300
A5 = (1748, 2480)   # 148 x 210 mm at 300 dpi
A4L = (3508, 2480)  # 297 x 210 mm landscape

def join(side, n):  # opens N-Health on sign-up; utm_source poster1..poster5 shows which poster brought the visit (kept short so the code stays coarse)
    return f'https://www.nhealth.com.ng/?utm_source=poster{n}#/auth?side={side}&mode=register'

# name, link, dummy-QR modules box, drawn-logo box (source pixels), QR error correction
POSTERS = [
    ('1-emergency', join('PATIENT', 1), (912, 1543, 1116, 1748), (95, 78, 792, 235), 'M'),
    ('2-blood', join('PATIENT', 2), (911, 1656, 1095, 1769), (65, 70, 542, 173), 'L'),  # box is short: the button covers its foot
    ('3-family', join('PATIENT', 3), (927, 1520, 1147, 1740), (74, 69, 924, 242), 'M'),
    ('4-doctors', join('PROVIDER', 4), (987, 1649, 1116, 1780), (62, 48, 583, 155), 'L'),
    ('5-pharmacy', join('PROVIDER', 5), (691, 1648, 847, 1803), (63, 74, 489, 144), 'L'),
]

def qr_img(url, size, ecc):
    q = qrcode.QRCode(error_correction=getattr(qrcode.constants, 'ERROR_CORRECT_' + ecc), border=0, box_size=20)
    q.add_data(url); q.make(fit=True)
    return q.make_image(fill_color='#0E1A33', back_color='white').convert('RGB').resize((size, size), Image.NEAREST)

def edge_color(im):
    w, h = im.size
    px = sorted((im.getpixel((x, y)) for y in range(0, h, 8) for x in (2, w - 3)), key=sum)
    return px[len(px) // 4]

def erase(img, box, pad):
    # fill the box row by row, blending the background found just left and right of it
    x0, y0, x1, y1 = box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad
    px = img.load(); n = 6
    for y in range(y0, y1):
        L = [sum(px[x0 - 1 - i, y][c] for i in range(n)) / n for c in range(3)]
        R = [sum(px[x1 + i, y][c] for i in range(n)) / n for c in range(3)]
        for x in range(x0, x1):
            t = (x - x0) / max(1, x1 - x0)
            px[x, y] = tuple(round(L[c] + (R[c] - L[c]) * t) for c in range(3))

def build(name, url, qbox, lbox, ecc, logo):
    im = Image.open(os.path.join(SRC, name + '.webp')).convert('RGB')
    w, h = im.size
    s = min(A5[0] / w, A5[1] / h)
    big = im.resize((round(w * s), round(h * s)), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=2))
    S = lambda b: [round(v * s) for v in b]
    # real logo in place of the drawn one, same place and height, never wider than the old one
    x0, y0, x1, y1 = S(lbox)
    erase(big, (x0, y0, x1, y1), round(12 * s))
    lh = round((y1 - y0) * 0.9); lw = round(logo.width * lh / logo.height)
    if lw > x1 - x0: lw = x1 - x0; lh = round(logo.height * lw / logo.width)
    big.paste(logo.resize((lw, lh), Image.LANCZOS), (x0, y0 + (y1 - y0 - lh) // 2), logo.resize((lw, lh), Image.LANCZOS))
    # real QR in place of the dummy code, drawn at full print resolution
    x0, y0, x1, y1 = S(qbox)
    p = round(6 * s)
    ImageDraw.Draw(big).rectangle((x0 - p, y0 - p, x1 + p, y1 if name == '2-blood' else y1 + p), fill='white')
    side = min(x1 - x0, y1 - y0)
    top = y0 + (y1 - y0 - side) // 2
    if name == '2-blood': side -= round(8 * s); top = y0 - round(2 * s)  # keep a white gap above the Join free button
    big.paste(qr_img(url, side, ecc), (x0 + (x1 - x0 - side) // 2, top))
    page = Image.new('RGB', A5, edge_color(im))
    page.paste(big, ((A5[0] - big.width) // 2, (A5[1] - big.height) // 2))
    return page

def main():
    tmp = os.path.join(tempfile.mkdtemp(), 'logo.png')
    subprocess.run(['node', os.path.join(ROOT, 'scripts/marketing/logo-png.cjs'), tmp], check=True)
    logo = Image.open(tmp).convert('RGBA'); logo = logo.crop(logo.getbbox())
    pages, done = [], []
    for name, url, qbox, lbox, ecc in POSTERS:
        page = build(name, url, qbox, lbox, ecc, logo)
        f = os.path.join(OUT, f'nhealth-photo-poster-{name}.png'); page.save(f, dpi=(DPI, DPI)); done.append((f, url))
        sheet = Image.new('RGB', A4L, 'white')
        sheet.paste(page, (0, 0)); sheet.paste(page, (A4L[0] - A5[0], 0))
        d = ImageDraw.Draw(sheet)
        for y in range(0, A4L[1], 40): d.line((A4L[0] // 2, y, A4L[0] // 2, y + 18), fill=(160, 160, 160), width=2)
        pages.append(sheet)
    pages[0].save(os.path.join(OUT, 'nhealth-photo-posters-A4-2up.pdf'), save_all=True, append_images=pages[1:], resolution=DPI)
    try:
        import zxingcpp
        for f, url in done:
            got = [r.text for r in zxingcpp.read_barcodes(Image.open(f))]
            print('OK  ' if got == [url] else 'FAIL', os.path.basename(f), got)
    except ImportError:
        print('zxing-cpp not installed: QR codes not checked')

main()
