# First set of photo posters (the owner's approved print PDF): swaps only the drawn logo for the real N-Health logo,
# on both copies of every page. Everything else, QR codes included, stays pixel-for-pixel as it was.
# Usage (repo root): python3 scripts/marketing/posters-photo-v1-logo.py   (needs PyMuPDF, Pillow, Playwright; zxing-cpp to self-check)
import io, os, subprocess, tempfile
import pymupdf
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
DIR = os.path.join(ROOT, 'marketing/posters/photo-v1')
A5W, A5H, RIGHT = 1748, 2480, 3508 - 1748
NAMES = ['1-emergency', '2-blood', '3-family', '4-doctors', '5-pharmacy']
# per poster: original artwork size and its drawn-logo box (artwork pixels); the PDF shows the artwork fitted on A5, centred
ART = [((1280, 1920), (69, 82, 501, 155)), ((1344, 1792), (70, 84, 538, 170)), ((1344, 1792), (72, 74, 540, 161)),
       ((1000, 2000), (46, 53, 417, 139)), ((1280, 1920), (66, 90, 608, 195))]

def erase(img, box, pad):
    x0, y0, x1, y1 = box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad
    px = img.load(); n = 6
    for y in range(y0, y1):
        L = [sum(px[x0 - 1 - i, y][c] for i in range(n)) / n for c in range(3)]
        R = [sum(px[x1 + i, y][c] for i in range(n)) / n for c in range(3)]
        for x in range(x0, x1):
            t = (x - x0) / max(1, x1 - x0)
            px[x, y] = tuple(round(L[c] + (R[c] - L[c]) * t) for c in range(3))

def main():
    tmp = os.path.join(tempfile.mkdtemp(), 'logo.png')
    subprocess.run(['node', os.path.join(ROOT, 'scripts/marketing/logo-png.cjs'), tmp], check=True)
    logo = Image.open(tmp).convert('RGBA'); logo = logo.crop(logo.getbbox())
    src = pymupdf.open(os.path.join(DIR, 'source-A4-2up.pdf'))
    pages = []
    for i, p in enumerate(src):
        sheet = Image.open(io.BytesIO(src.extract_image(p.get_images()[0][0])['image'])).convert('RGB')
        (w, h), box = ART[i]
        s = min(A5W / w, A5H / h); ox, oy = (A5W - round(w * s)) // 2, (A5H - round(h * s)) // 2
        x0, y0, x1, y1 = [round(v * s) for v in box]
        lh = round((y1 - y0) * 0.9); lw = round(logo.width * lh / logo.height)
        if lw > x1 - x0: lw = x1 - x0; lh = round(logo.height * lw / logo.width)
        lg = logo.resize((lw, lh), Image.LANCZOS)
        for hx in (0, RIGHT):
            bx = (hx + ox + x0, oy + y0, hx + ox + x1, oy + y1)
            erase(sheet, bx, round(10 * s))
            sheet.paste(lg, (bx[0], bx[1] + (y1 - y0 - lh) // 2), lg)
        sheet.crop((0, 0, A5W, A5H)).save(os.path.join(DIR, f'nhealth-photo-poster-{NAMES[i]}.png'), dpi=(300, 300))
        pages.append(sheet)
    pages[0].save(os.path.join(DIR, 'nhealth-photo-posters-A4-2up.pdf'), save_all=True, append_images=pages[1:], resolution=300, quality=95)
    try:
        import zxingcpp
        for i, sh in enumerate(pages):
            print(NAMES[i], [r.text.split('campaign=')[1] for r in zxingcpp.read_barcodes(sh)])
    except ImportError:
        print('zxing-cpp not installed: QR codes not checked')

main()
