# Puts the real sign-up QR codes into the owner's photo posters (the blank QR boxes), fits each poster
# on A5 at 300 dpi without cropping or stretching, and prints two per A4 landscape sheet.
# Usage (repo root): python3 scripts/marketing/posters-photo.py  (needs Pillow + qrcode; opencv to self-check the QR codes)
import os
from PIL import Image, ImageDraw, ImageFilter
import qrcode

ROOT = os.path.join(os.path.dirname(__file__), '../..')
SRC = os.path.join(ROOT, 'marketing/posters/photo/source')
OUT = os.path.join(ROOT, 'marketing/posters/photo')
DPI = 300
A5 = (1748, 2480)  # 148 x 210 mm at 300 dpi
A4L = (3508, 2480)  # 297 x 210 mm landscape at 300 dpi

def join(side, campaign):
    return f'https://www.nhealth.com.ng/?utm_source=poster&utm_medium=print&utm_campaign={campaign}#/auth?side={side}&mode=register'

# file, QR link, QR box in the source image (x0, y0, x1, y1): the blank square, or the dummy code on poster 2
POSTERS = [
    ('1-emergency', join('PATIENT', 'emergency'), (110, 1622, 324, 1829)),
    ('2-blood', join('PATIENT', 'blood'), (178, 1428, 391, 1640)),
    ('3-family', join('PATIENT', 'family'), (135, 1496, 360, 1709)),
    ('4-doctors', join('PROVIDER', 'doctors'), (95, 1668, 342, 1909)),
    ('5-pharmacy', join('PROVIDER', 'pharmacy'), (115, 1638, 323, 1836)),
]

def qr_img(url, size):
    q = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, border=0, box_size=20)
    q.add_data(url); q.make(fit=True)
    return q.make_image(fill_color='#0E1A33', back_color='white').convert('RGB').resize((size, size), Image.NEAREST)

def edge_color(im):
    # background for the margins: the poster's own dark navy, sampled from its side edges
    w, h = im.size
    px = [im.getpixel((x, y)) for y in range(0, h, 8) for x in (2, w - 3)]
    px.sort(key=sum)
    return px[len(px) // 4]

def build(name, url, box):
    im = Image.open(os.path.join(SRC, name + '.webp')).convert('RGB')
    w, h = im.size
    s = min(A5[0] / w, A5[1] / h)  # fit whole poster on A5, never crop or stretch
    nw, nh = round(w * s), round(h * s)
    big = im.resize((nw, nh), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=2))
    page = Image.new('RGB', A5, edge_color(im))
    ox, oy = (A5[0] - nw) // 2, (A5[1] - nh) // 2
    page.paste(big, (ox, oy))
    # QR drawn at full print resolution (sharp), centred in the box with a white quiet zone
    x0, y0, x1, y1 = [round(v * s) for v in box]
    bw, bh = x1 - x0, y1 - y0
    side = int(min(bw, bh) * 0.84)
    ImageDraw.Draw(page).rectangle((ox + x0 + 6, oy + y0 + 6, ox + x1 - 6, oy + y1 - 6), fill='white')
    page.paste(qr_img(url, side), (ox + x0 + (bw - side) // 2, oy + y0 + (bh - side) // 2))
    return page

def main():
    pages, check = [], []
    for name, url, box in POSTERS:
        p = build(name, url, box)
        f = os.path.join(OUT, f'nhealth-photo-poster-{name}.png')
        p.save(f, dpi=(DPI, DPI)); check.append((f, url))
        sheet = Image.new('RGB', A4L, 'white')
        sheet.paste(p, (0, 0)); sheet.paste(p, (A4L[0] - A5[0], 0))
        d = ImageDraw.Draw(sheet)
        for y in range(0, A4L[1], 40): d.line((A4L[0] // 2, y, A4L[0] // 2, y + 18), fill=(160, 160, 160), width=2)
        pages.append(sheet)
    pages[0].save(os.path.join(OUT, 'nhealth-photo-posters-A4-2up.pdf'), save_all=True, append_images=pages[1:], resolution=DPI)
    try:  # self-check: every QR must decode to its sign-up link
        import cv2
        det = cv2.QRCodeDetector()
        for f, url in check:
            img = cv2.imread(f); got = ''
            for sc in (1, .6, .4, .3, .25):
                got = det.detectAndDecode(cv2.resize(img, None, fx=sc, fy=sc))[0]
                if got: break
            print(('OK  ' if got == url else 'FAIL'), os.path.basename(f), got)
    except ImportError:
        print('opencv not installed: QR codes not checked')

main()
