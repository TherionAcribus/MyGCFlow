"""Assemble les images capturées (capture.mjs) en vignettes webp animées des
préréglages du survol 3D, posées dans static/images/ — une passe par
préréglage : rééchantillonnage à 24 images exactement, rognage au format de
la vignette, réduction à 288 px de large (retina ×2 des ~144 px affichés),
webp animé en boucle à 8 i/s. Produit EN PLUS, à côté de chaque animé, une
image fixe `p3d-preset-{name}-still.webp` (frame du milieu de la série, même
recadrage) — celle que l'interface montre sous réduction de mouvement ou
quand l'utilisateur suspend l'animation des vignettes.

Usage : .venv/Scripts/python.exe tools/capture_p3d_presets/assemble_webp.py
"""

from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
FRAMES = HERE / 'frames'
OUT = Path(__file__).resolve().parents[2] / 'static' / 'images'

PRESETS = ['balade', 'cinema', 'panorama']
FRAME_COUNT = 24
WIDTH = 288
# Format de la fente de vignette : les cartes font ~145 px de large pour
# 48 px de haut — un ratio un peu plus large que 3:1 couvre sans surprise.
ASPECT = 2.9
DURATION_MS = 125  # 8 images/s — boucle de 3 s sur 24 images
QUALITY = 72


def cover_crop(img: Image.Image, aspect: float) -> Image.Image:
    """Rogne au ratio visé en mode « cover » centré sur le tiers supérieur —
    la caméra du survol tient le terrain dans la moitié basse et le ciel en
    haut : le centre vertical légèrement remonté garde l'horizon."""
    w, h = img.size
    target_h = w / aspect
    if target_h <= h:
        top = max(0, int((h - target_h) * 0.42))
        return img.crop((0, top, w, top + int(target_h)))
    target_w = h * aspect
    left = int((w - target_w) / 2)
    return img.crop((left, 0, left + int(target_w), h))


def assemble(preset: str) -> None:
    folder = FRAMES / preset
    paths = sorted(folder.glob('*.png'))
    if len(paths) < 4:
        raise SystemExit(f'{preset} : trop peu d\'images ({len(paths)}) dans {folder}')
    # Rééchantillonnage à FRAME_COUNT images, régulièrement espacées sur la
    # série capturée (les jalons de q ratés s'y lissent).
    picked = [paths[round(i * (len(paths) - 1) / (FRAME_COUNT - 1))] for i in range(FRAME_COUNT)]
    frames = []
    for p in picked:
        img = Image.open(p).convert('RGB')
        img = cover_crop(img, ASPECT)
        img = img.resize((WIDTH, round(WIDTH / ASPECT)), Image.LANCZOS)
        frames.append(img)
    out = OUT / f'p3d-preset-{preset}.webp'
    frames[0].save(
        out, save_all=True, append_images=frames[1:],
        duration=DURATION_MS, loop=0, quality=QUALITY, method=6,
    )
    size_kb = out.stat().st_size / 1024
    print(f'{out.name} : {len(frames)} images, {size_kb:.0f} ko, {frames[0].size[0]}×{frames[0].size[1]}')
    # Image fixe de la version sous réduction de mouvement (et de la pause
    # des vignettes) : la frame du milieu de la série — cœur de la fenêtre
    # de capture, le massif en vue — même recadrage, qualité 80.
    still = OUT / f'p3d-preset-{preset}-still.webp'
    frames[len(frames) // 2].save(still, quality=80, method=6)
    print(f'{still.name} : image fixe, {still.stat().st_size / 1024:.0f} ko')


if __name__ == '__main__':
    for preset in PRESETS:
        assemble(preset)
