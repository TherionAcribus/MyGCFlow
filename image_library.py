"""Dossier images/ : les images de l'utilisateur posées sur la carte.

Avatar, logo d'association… (onglet Images, MyGCFlow_Plan_Images.md). Chaque
image envoyée est NORMALISÉE avant d'être gardée : vérifiée par Pillow,
redressée selon son orientation EXIF, réduite à IMAGE_MAX_SIDE px sur son
grand côté, convertie en sRGB selon son profil ICC embarqué, réencodée en
PNG si elle a de la transparence, en JPEG sinon. Le navigateur ne reçoit
donc jamais qu'un fichier propre, léger, servi par le
serveur local — la même origine que la page, condition pour que le canvas de
la vidéo ne soit pas « contaminé » (export impossible).

Le nom du fichier est l'empreinte de son contenu normalisé : la même image
envoyée deux fois n'est stockée qu'une fois, et un nom ne désigne jamais deux
contenus (servi avec un cache long). Le nom d'origine, lisible, vit dans les
réglages (images.items[] / images.evolution_items[].name) et dans names.json
pour la bibliothèque — jamais sur le nom du fichier.

Une image n'est jamais balayée : elle reste dans la bibliothèque jusqu'au
retrait manuel (POST /api/images/delete). Seuls les envois interrompus —
les fichiers .upload-*.part laissés par save_image — sont balayés passé un
délai de grâce.
"""

import hashlib
import io
import json
import os
import re
import tempfile
import time

from PIL import Image, ImageCms, ImageOps, UnidentifiedImageError

import paths

# HEIC/HEIF (photos iPhone) : greffon Pillow optionnel. Présent, il
# enregistre un décodeur et Image.open lit les .heic comme tout autre
# format ; absent, l'envoi d'un HEIC reste refusé (message « format » — la
# boîte ftyp le fait reconnaître comme image, cf. _looks_like_heif).
try:
    import pillow_heif
    pillow_heif.register_heif_opener()
    _HEIF_READABLE = True
except ImportError:
    _HEIF_READABLE = False

# Envoi refusé au-delà (le fichier brut, avant réduction). 50 Mo couvre les
# JPEG des boîtiers 61 MP (Sony A7R IV/V, Leica M11 : typiquement 20-40 Mo) —
# les octets du fichier coûtent peu de mémoire à côté du décodage, c'est la
# limite de pixels qui protège.
IMAGE_MAX_UPLOAD_BYTES = 50 * 1024 * 1024
# Grand côté après normalisation. En 2160p, la vidéo agrandit l'aperçu
# d'environ ×3 : à 1024 px, un logo de plus de ~330 px dans l'aperçu était
# dessiné à partir d'une source trop petite (flou, pire en « cover » qui
# rogne). 2048 px couvre les tailles usuelles en 4K et reste léger.
IMAGE_MAX_SIDE = 2048
# Garde-fous contre les « bombes de décompression » (fichier minuscule
# déclarant des dimensions gigantesques) : refusées avant tout décodage. La
# limite dépend du format parce que seuls JPEG/MPO sont décodés à résolution
# réduite (draft_reduced : un 200 MP est décodé en ~4 MP à l'échelle 8) —
# pour les autres formats, la mémoire du décodage suit les pixels déclarés
# (~4 octets par pixel en RGBA), et 50 Mpx y plafonne le décodage à ~200 Mo.
IMAGE_MAX_SOURCE_PIXELS = 50_000_000
# JPEG/MPO, protégés par le décodage réduit : couvre les téléphones 108/200 MP
# et le pixel-shift 240 MP des boîtiers.
IMAGE_MAX_SOURCE_PIXELS_JPEG = 250_000_000

# Le garde-fou « bombe de décompression » de Pillow frappe dès l'ouverture —
# erreur au-delà du double de MAX_IMAGE_PIXELS, avant même que le format soit
# connu : avec son défaut (~89,5 Mpx), un JPEG de 200 MP serait tué avant
# d'être accepté. Aligné sur la plus permissive des limites de l'app : le
# contrôle fin de _check_pixels (format par format, avant tout décodage)
# prime toujours avec la bonne raison de refus, et le filet de Pillow reste
# en place au-delà de 500 Mpx pour toute autre ouverture d'image, présente
# ou future.
Image.MAX_IMAGE_PIXELS = IMAGE_MAX_SOURCE_PIXELS_JPEG

JPEG_QUALITY = 90
# Formats acceptés à l'envoi (Image.format). GIF comme MPO : première image
# seulement. Un MPO est un JPEG multi-images (mode portrait avec carte de
# profondeur, certains appareils Samsung/DJI/Fuji) dont la première image est
# la photo — le ré-encodage en JPEG/PNG ne garde qu'elle.
ACCEPTED_FORMATS = frozenset({'PNG', 'JPEG', 'WEBP', 'GIF', 'MPO'} | ({'HEIF'} if _HEIF_READABLE else set()))

# Marques des fichiers HEIC/HEIF (boîte « ftyp » en tête, marque à
# l'octet 8 puis compatibles). Un HEIC envoyé sans le greffon est ainsi
# distingué d'un non-image : refus « format » plutôt qu'« illisible ».
_HEIF_BRANDS = (b'heic', b'heix', b'hevc', b'hevx', b'heim', b'heis', b'hevm', b'hevs')


def _looks_like_heif(data):
    return len(data) > 12 and data[4:8] == b'ftyp' \
        and any(brand in data[8:96] for brand in _HEIF_BRANDS)

# Balayage des envois interrompus (.upload-*.part) : ce délai protège un
# envoi encore en cours, dont l'écriture n'est pas achevée.
IMAGE_SWEEP_GRACE_S = 3600

_UPLOAD_PART_PREFIX = '.upload-'
# Nom d'un fichier du dossier : empreinte + extension produite ici.
_NAME_RE = re.compile(r'[0-9a-f]{16}\.(?:png|jpg)')

# names.json : {<fichier>: <nom d'origine>} — la bibliothèque affiche
# « logo-club » plutôt que « Image n ». Fichier étranger au motif _NAME_RE :
# jamais balayé, jamais servi, ignoré par list_image_files.
_NAMES_FILE = 'names.json'


class InvalidImage(ValueError):
    """Fichier refusé. `reason` : 'too_large', 'not_image', 'format',
    'too_many_pixels' — le message montré à l'utilisateur en dépend."""

    def __init__(self, reason):
        super().__init__(reason)
        self.reason = reason


def safe_image_name(name):
    """Nom d'un fichier du dossier images/, jamais un chemin ; '' sinon."""
    if isinstance(name, str) and _NAME_RE.fullmatch(name):
        return name
    return ''


def _load_names():
    """Noms d'origine des fichiers du dossier ({fichier: nom}), {} si
    names.json est absent ou illisible."""
    try:
        with open(os.path.join(paths.images_dir(), _NAMES_FILE),
                  encoding='utf-8') as src:
            names = json.load(src)
    except (OSError, ValueError):
        return {}
    return names if isinstance(names, dict) else {}


def _save_names(names):
    """Écrit names.json atomiquement (comme save_image). Les entrées dont le
    fichier n'existe plus dans le dossier — retrait extérieur, os.remove —
    sont écartées."""
    folder = paths.images_dir()
    try:
        present = {entry.name for entry in os.scandir(folder)
                   if entry.is_file() and safe_image_name(entry.name)}
    except OSError:
        present = set()
    names = {f: n for f, n in names.items() if f in present}
    fd, tmp_path = tempfile.mkstemp(dir=folder, prefix=_UPLOAD_PART_PREFIX, suffix='.part')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as out:
            json.dump(names, out, ensure_ascii=False)
        os.replace(tmp_path, os.path.join(folder, _NAMES_FILE))
    except BaseException:
        try:
            os.remove(tmp_path)
        except OSError:
            pass
        raise


def _origin_name(name):
    """Nom d'origine lisible : « C:\\divers\\logo club.png » → « logo club »
    (base du chemin, sans l'extension finale, 80 caractères au plus)."""
    base = os.path.basename(str(name).replace('\\', '/'))
    return os.path.splitext(base)[0].strip()[:80]


def _has_transparency(img):
    """Vrai si l'image a de la transparence réellement utilisée (un PNG RGBA
    entièrement opaque devient un JPEG, bien plus léger)."""
    if img.mode in ('RGBA', 'LA', 'PA') or (img.mode == 'P' and 'transparency' in img.info):
        alpha = img.convert('RGBA').getchannel('A')
        return alpha.getextrema()[0] < 255
    return False


def draft_reduced(source, target_side):
    """Demande au décodeur un JPEG à résolution réduite quand l'image est
    bien plus grande que sa taille finale (`target_side` sur le grand côté) :
    une photo 48 MP est décodée en 4032×3024 au lieu de 8064×6048 — moitié
    moins de temps, quatre fois moins de mémoire, et `thumbnail()` achève
    la réduction au Lanczos près. La boîte est proportionnelle à l'image :
    la réduction étant uniforme, les deux dimensions se ramènent au grand
    côté (une boîte carrée ne réduirait presque jamais — la hauteur y est
    déjà sous la cible), et la rotation EXIF ne change rien au ratio. Sans
    effet sur les autres formats : draft n'y est pas implémenté."""
    width, height = source.size
    side = max(width, height)
    if side <= target_side or width < 1 or height < 1:
        return
    ratio = target_side / side
    source.draft('RGB', (max(1, round(width * ratio)), max(1, round(height * ratio))))


def _to_srgb(img, icc):
    """Image ramenée en sRGB d'après son profil ICC embarqué (Display P3
    des iPhone, Adobe RGB des reflex) : sans conversion, le fichier ré-encodé
    n'est pas marqué et ses valeurs étaient lues comme du sRGB — couleurs
    ternies. Inchangée sans profil, ou si celui-ci est illisible ou
    inconvertible : mieux vaut les couleurs brutes qu'un refus."""
    if not icc:
        return img
    try:
        source_profile = ImageCms.ImageCmsProfile(io.BytesIO(icc))
        srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile('sRGB'))
        return ImageCms.profileToProfile(img, source_profile, srgb, outputMode=img.mode)
    except (OSError, ImageCms.PyCMSError):
        return img


def _check_pixels(fmt, width, height):
    """Refuse les images déclarant trop de pixels. La limite dépend du
    format : seuls JPEG/MPO sont décodés à résolution réduite (draft) —
    pour les autres, la mémoire du décodage suit les pixels déclarés."""
    limit = IMAGE_MAX_SOURCE_PIXELS_JPEG if fmt in ('JPEG', 'MPO') else IMAGE_MAX_SOURCE_PIXELS
    if width * height > limit:
        raise InvalidImage('too_many_pixels')


def verify_image(data):
    """Image déjà normalisée (réimport d'une archive) → (extension, (l, h)).

    Mêmes contrôles qu'à l'envoi, SANS ré-encodage : les octets sont gardés
    tels quels — l'aller-retour export/import ne dégrade plus la photo
    d'une génération JPEG à chaque fois, et l'empreinte du contenu (le nom
    du fichier) est stable, donc le dédoublonnage la reconnaît. Lève
    InvalidImage comme normalize_image ; un format que la normalisation
    n'écrit pas (WebP, GIF, HEIF) est refusé par 'format' — l'appelant
    retombe sur normalize_image s'il tient à l'accepter."""
    if len(data) > IMAGE_MAX_UPLOAD_BYTES:
        raise InvalidImage('too_large')
    try:
        with Image.open(io.BytesIO(data)) as probe:
            fmt = probe.format
            width, height = probe.size
            probe.verify()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        raise InvalidImage('format' if _looks_like_heif(data) else 'not_image')
    if fmt not in ('JPEG', 'PNG'):
        raise InvalidImage('format')
    _check_pixels(fmt, width, height)
    # Le décodage complet est vérifié (verify() ne lit que l'en-tête) : une
    # image tronquée dans l'archive ne doit pas partir en bibliothèque.
    try:
        with Image.open(io.BytesIO(data)) as check:
            check.seek(0)
            check.load()
    except (OSError, ValueError, Image.DecompressionBombError):
        raise InvalidImage('not_image')
    return ('jpg' if fmt == 'JPEG' else 'png'), (width, height)


def normalize_image(data):
    """Octets d'une image envoyée → (octets normalisés, extension, (l, h)).

    Lève InvalidImage si le fichier est trop lourd, n'est pas une image, est
    d'un format non accepté ou déclare trop de pixels."""
    if len(data) > IMAGE_MAX_UPLOAD_BYTES:
        raise InvalidImage('too_large')
    try:
        with Image.open(io.BytesIO(data)) as probe:
            fmt = probe.format
            width, height = probe.size
            probe.verify()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        raise InvalidImage('format' if _looks_like_heif(data) else 'not_image')
    if fmt not in ACCEPTED_FORMATS:
        raise InvalidImage('format')
    _check_pixels(fmt, width, height)

    try:
        # verify() laisse l'objet inutilisable : réouverture pour le décodage.
        with Image.open(io.BytesIO(data)) as source:
            source.seek(0)
            icc = source.info.get('icc_profile')
            draft_reduced(source, IMAGE_MAX_SIDE)
            img = ImageOps.exif_transpose(source)
            alpha = _has_transparency(img)
            img = img.convert('RGBA' if alpha else 'RGB')
            img.thumbnail((IMAGE_MAX_SIDE, IMAGE_MAX_SIDE), Image.Resampling.LANCZOS)
            img = _to_srgb(img, icc)
            out = io.BytesIO()
            if alpha:
                img.save(out, 'PNG', optimize=True)
                ext = 'png'
            else:
                img.save(out, 'JPEG', quality=JPEG_QUALITY, optimize=True)
                ext = 'jpg'
            return out.getvalue(), ext, img.size
    except (OSError, ValueError, Image.DecompressionBombError):
        raise InvalidImage('not_image')


def save_image(data, name=''):
    """Normalise et enregistre une image dans images/.

    Renvoie {'file', 'width', 'height', 'size_bytes'}. Un contenu déjà présent
    n'est pas réécrit (sa date est rafraîchie : de nouveau choisi, il repasse
    en tête de la bibliothèque, triée du plus récent au plus ancien). `name`,
    le nom d'origine du fichier envoyé, est retenu dans names.json pour la
    bibliothèque (indépendant du nom des réglages)."""
    normalized, ext, (width, height) = normalize_image(data)
    filename = f"{hashlib.sha256(normalized).hexdigest()[:16]}.{ext}"
    folder = paths.ensure_dir(paths.images_dir())
    final_path = os.path.join(folder, filename)
    if os.path.exists(final_path):
        try:
            os.utime(final_path)
        except OSError:
            pass
    else:
        fd, tmp_path = tempfile.mkstemp(dir=folder, prefix=_UPLOAD_PART_PREFIX, suffix='.part')
        try:
            with os.fdopen(fd, 'wb') as out:
                out.write(normalized)
            os.replace(tmp_path, final_path)
        except BaseException:
            try:
                os.remove(tmp_path)
            except OSError:
                pass
            raise
    origin = _origin_name(name)
    if origin:
        names = _load_names()
        if names.get(filename) != origin:
            names[filename] = origin
            _save_names(names)
    return {'file': filename, 'width': width, 'height': height, 'size_bytes': len(normalized)}


def _value(obj, key, default=None):
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def referenced_image_files(images_settings):
    """Images que les préférences désignent : celles des listes de chaque
    page (principale `items`, Évolution `evolution_items`, Mes poses
    `poses_items`, Parcours `parcours_items` — sinon une image posée
    seulement sur une autre page passerait pour inutilisée) et celles des configurations nommées (pour
    pouvoir les réappliquer)."""
    referenced = set()

    def collect(items):
        for item in items or []:
            name = safe_image_name(_value(item, 'file'))
            if name:
                referenced.add(name)

    if images_settings is None:
        return referenced
    collect(_value(images_settings, 'items'))
    collect(_value(images_settings, 'evolution_items'))
    collect(_value(images_settings, 'poses_items'))
    collect(_value(images_settings, 'parcours_items'))
    for config in _value(images_settings, 'configs') or []:
        collect(_value(config, 'items'))
    return referenced


def list_image_files(referenced):
    """Contenu du dossier : {'files': [{'file', 'size_bytes', 'width',
    'height', 'referenced', 'modified', 'name'}], 'total_bytes'}, du plus
    récent au plus ancien (la bibliothèque propose d'abord les derniers
    envois). 'name' est le nom d'origine retenu dans names.json, '' sinon."""
    folder = paths.images_dir()
    names = _load_names()
    files = []
    try:
        entries = list(os.scandir(folder))
    except OSError:
        entries = []
    for entry in entries:
        if not entry.is_file() or not safe_image_name(entry.name):
            continue
        try:
            stat = entry.stat()
            # Lecture de l'en-tête seulement : les pixels ne sont pas décodés.
            with Image.open(entry.path) as img:
                width, height = img.size
        except (OSError, UnidentifiedImageError):
            continue
        files.append({
            'file': entry.name,
            'size_bytes': stat.st_size,
            'width': width,
            'height': height,
            'referenced': entry.name in referenced,
            'modified': stat.st_mtime,
            'name': names.get(entry.name, ''),
        })
    files.sort(key=lambda f: (-f['modified'], f['file']))
    return {'files': files, 'total_bytes': sum(f['size_bytes'] for f in files)}


def sweep_partial_uploads(now=None, grace_s=IMAGE_SWEEP_GRACE_S):
    """Supprime les envois interrompus (fichiers .upload-*.part laissés par
    save_image) passé le délai de grâce. Renvoie les noms supprimés. Les
    images ne sont jamais balayées — elles restent dans la bibliothèque
    jusqu'au retrait manuel — et les fichiers étrangers au dossier (autre
    nom) ne sont jamais touchés."""
    folder = paths.images_dir()
    cutoff = (now if now is not None else time.time()) - grace_s
    removed = []
    try:
        entries = list(os.scandir(folder))
    except OSError:
        return removed
    for entry in entries:
        if not entry.is_file() or not entry.name.startswith(_UPLOAD_PART_PREFIX):
            continue
        try:
            if entry.stat().st_mtime >= cutoff:
                continue
            os.remove(entry.path)
            removed.append(entry.name)
        except OSError:
            pass
    return removed


def delete_image_file(name):
    """Supprime une image du dossier, et son nom d'origine de names.json.
    False si elle n'y était pas."""
    safe = safe_image_name(name)
    if not safe:
        return False
    path = os.path.join(paths.images_dir(), safe)
    if not os.path.isfile(path):
        return False
    os.remove(path)
    names = _load_names()
    if safe in names:
        del names[safe]
        _save_names(names)
    return True
