// Dessin du bloc texte des cartons de la page Parcours (parcours_cards.mjs)
// sur un canevas 2D : dans la lecture et la vidéo (couche `parcours-head`),
// et dans les vignettes des designs de l'onglet Style › Cartons.
//
// Quatre designs (`design` de cardAppearance) :
// - `box`    : encadré arrondi de la couleur de fond ;
// - `banner` : encadré plein à la couleur d'accent, texte contrasté ;
// - `band`   : bande sur toute la largeur de l'image, filets d'accent ;
// - `text`   : texte seul, liseré de la couleur du fond.
//
// En deux temps : `cardLayout` mesure (taille du bloc, utile pour poser les
// photos au-dessus), `drawCardBox` dessine. Aucun DOM ici : la police de la
// page est fournie par l'appelant (testable sous Node avec un faux contexte).
import { infoColors, infoFontFamily } from './parcours_info_draw.mjs';
import { graphemes } from './name_labels.mjs';

const ROLE_SIZES = [30, 17, 13];
const ROLE_WEIGHTS = [700, 400, 400];

function fitText(ctx, text, maxWidth) {
    if (!(maxWidth > 0) || ctx.measureText(text).width <= maxWidth) return text;
    const chars = graphemes(text);
    let lo = 0;
    let hi = chars.length;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (ctx.measureText(`${chars.slice(0, mid).join('')}…`).width <= maxWidth) lo = mid;
        else hi = mid - 1;
    }
    return `${chars.slice(0, Math.max(1, lo)).join('').trimEnd()}…`;
}

// Couleurs d'un carton : celles de la fiche pour le même design (l'encadré
// et la bande reprennent la fiche « carte »), titre à l'accent sur demande —
// sauf en bandeau, où l'accent est déjà le fond.
export function cardColors(look) {
    const infoDesign = look.design === 'banner' ? 'banner' : look.design === 'text' ? 'text' : 'card';
    const colors = infoColors(infoDesign, {
        textColor: look.textColor,
        backgroundColor: look.backgroundColor,
        backgroundOpacity: look.backgroundOpacity,
        accent: look.accent,
    });
    const title = look.titleAccent && look.design !== 'banner' ? look.accent : colors.text;
    return { ...colors, title };
}

// Mesure du bloc texte. `lines` : textes, dans l'ordre (le premier au style
// du titre, le deuxième du sous-titre, les autres du détail) ; `look` :
// cardAppearance ; `opts` : ratio (densité), pageFamily (police de la page
// pour « sans »), maxWidth (px du canevas, largeur utile de l'image).
// → null sans ligne.
export function cardLayout(ctx, lines, look, opts = {}) {
    const list = (lines || []).filter((line) => typeof line === 'string' && line.trim());
    if (!ctx || !list.length) return null;
    const ratio = Number(opts.ratio) || 1;
    const scale = ratio * (Number(look.size) || 100) / 100;
    const family = infoFontFamily(look.font, opts.pageFamily || null);
    const padX = 28 * scale;
    const padY = 18 * scale;
    const gap = 8 * scale;
    const maxText = Math.max(40 * ratio, (Number(opts.maxWidth) || Infinity) - padX * 2);
    ctx.save();
    const measured = list.map((raw, i) => {
        const role = Math.min(i, 2);
        const size = ROLE_SIZES[role] * scale;
        const weight = ROLE_WEIGHTS[role];
        const font = `${weight} ${size}px ${family}`;
        ctx.font = font;
        const upper = role === 0 && look.uppercase ? raw.toLocaleUpperCase() : raw;
        const text = fitText(ctx, upper, maxText);
        return { text, role, size, font, w: ctx.measureText(text).width };
    });
    ctx.restore();
    let h = padY;
    for (const [i, line] of measured.entries()) {
        line.dy = h;
        h += line.size + (i < measured.length - 1 ? gap : 0);
    }
    h += padY;
    const w = Math.max(...measured.map((line) => line.w)) + padX * 2;
    return { lines: measured, w, h, ratio, scale, design: look.design, colors: cardColors(look) };
}

// Dessine le bloc mesuré, centré sur `cx`, son haut à `top`. `width` :
// largeur de l'image (bande pleine largeur).
export function drawCardBox(ctx, layout, cx, top, opts = {}) {
    if (!ctx || !layout) return;
    const { colors, design, scale, w, h } = layout;
    ctx.save();
    if (colors.fill) {
        ctx.fillStyle = colors.fill;
        ctx.beginPath();
        if (design === 'band') {
            const width = Number(opts.width) || ctx.canvas?.width || w;
            ctx.rect(0, top, width, h);
        } else if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(cx - w / 2, top, w, h, 14 * scale);
        } else {
            ctx.rect(cx - w / 2, top, w, h);
        }
        ctx.fill();
    }
    if (design === 'band') {
        // Filets d'accent en haut et en bas de la bande.
        const width = Number(opts.width) || ctx.canvas?.width || w;
        const line = Math.max(1, 3 * scale);
        ctx.fillStyle = colors.accent;
        ctx.fillRect(0, top, width, line);
        ctx.fillRect(0, top + h - line, width, line);
    }
    // Sans fond (design « texte »), le liseré détache les lignes de la carte.
    const halo = colors.fill ? null : colors.halo;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const line of layout.lines) {
        ctx.font = line.font;
        const y = top + line.dy;
        if (halo) {
            ctx.strokeStyle = halo;
            ctx.lineWidth = Math.max(2 * layout.ratio, line.size * 0.22);
            ctx.lineJoin = 'round';
            ctx.strokeText(line.text, cx, y);
        }
        ctx.fillStyle = line.role === 0 ? colors.title : colors.muted;
        ctx.fillText(line.text, cx, y);
    }
    ctx.restore();
}
