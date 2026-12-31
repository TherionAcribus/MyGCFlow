// Dessin de la météo d'un parcours sur un canevas 2D : pastille (icône +
// température) et parapluie du géocacheur, dans la lecture et la vidéo.
//
// Aucun DOM ici : la police de la page est fournie par l'appelant (testable
// sous Node avec un faux contexte).
import { infoColors, infoFontFamily } from './parcours_info_draw.mjs';
import { drawSky, temperatureText } from './parcours_sky_draw.mjs';

// Taille de la pastille (px du canevas). La largeur du texte est celle de
// « −88° » : la pastille ne respire pas quand la température passe de 9 à 10.
export function badgeLayout(ctx, badge, look, { ratio = 1, pageFamily = null } = {}) {
    if (!badge) return null;
    const icon = 30 * ratio;
    const pad = 10 * ratio;
    const font = `600 ${Math.round(20 * ratio)}px ${infoFontFamily(look?.font || 'sans', pageFamily)}`;
    ctx.save();
    ctx.font = font;
    const textW = badge.temp === null ? 0 : ctx.measureText('−88°').width;
    ctx.restore();
    const hasIcon = badge.sky !== null || !!badge.from?.sky;
    return {
        icon: hasIcon ? icon : 0, pad, font, ratio,
        gap: hasIcon && textW ? 6 * ratio : 0,
        textW,
        h: icon + pad * 1.2,
        w: pad * 2 + (hasIcon ? icon : 0) + (hasIcon && textW ? 6 * ratio : 0) + textW,
    };
}

export function drawWeatherBadge(ctx, badge, layout, look, x, y, alpha = 1) {
    if (!badge || !layout || !(alpha > 0)) return;
    const colors = infoColors('card', {
        textColor: look.textColor, backgroundColor: look.backgroundColor,
        // Un fond trop transparent laisserait les nuages gris se perdre.
        backgroundOpacity: Math.max(60, look.backgroundOpacity), accent: look.accent,
    });
    const { w, h, pad, icon, gap, ratio } = layout;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
    ctx.shadowBlur = 6 * ratio;
    ctx.shadowOffsetY = 1.5 * ratio;
    ctx.fillStyle = colors.fill;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, h / 2);
    else ctx.rect(x, y, w, h);
    ctx.fill();
    ctx.restore();
    if (icon) {
        const cx = x + pad + icon / 2;
        const cy = y + h / 2;
        const base = ctx.globalAlpha;
        if (badge.from?.sky && badge.mix < 1) {
            ctx.globalAlpha = base * (1 - badge.mix);
            drawSky(ctx, badge.from.sky, badge.from.night, cx, cy, icon);
        }
        ctx.globalAlpha = base * badge.mix;
        if (badge.sky) drawSky(ctx, badge.sky, badge.night, cx, cy, icon);
        ctx.globalAlpha = base;
    }
    if (badge.temp !== null) {
        ctx.font = layout.font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = colors.text;
        ctx.fillText(temperatureText(badge.temp), x + pad + icon + gap + layout.textW / 2, y + h / 2 + ratio);
    }
    ctx.restore();
}

const UMBRELLA = '#e03131';
const UMBRELLA_DARK = '#b02525';

// Parapluie au-dessus du géocacheur, centré en (x, y), de rayon `radius`.
// `open` : 0 (fermé) à 1 ; `wind` : vent d'ouest en est (km/h) — il se penche
// face à lui.
export function drawUmbrella(ctx, x, y, { ratio = 1, radius = 14, open = 1, wind = 0 } = {}) {
    if (!(open > 0)) return;
    const r = 21 * ratio;
    const width = r * (0.25 + 0.75 * open);
    const tilt = Math.max(-0.35, Math.min(0.35, wind / 90));
    ctx.save();
    ctx.globalAlpha *= Math.min(1, open * 2);
    ctx.translate(x, y);
    ctx.rotate(-tilt);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const base = -(radius + 3) * ratio;       // bord bas de la toile
    const top = base - r * 0.72;
    // Manche, jusqu'au géocacheur, et pointe.
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4.5 * ratio;
    ctx.beginPath();
    ctx.moveTo(0, -radius * ratio);
    ctx.lineTo(0, top - 3 * ratio);
    ctx.stroke();
    ctx.strokeStyle = '#343a40';
    ctx.lineWidth = 2 * ratio;
    ctx.stroke();
    // Toile : dôme, bord bas en trois festons.
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = 5 * ratio;
    ctx.shadowOffsetY = 1.5 * ratio;
    ctx.beginPath();
    ctx.moveTo(-width, base);
    ctx.bezierCurveTo(-width, base - r * 0.55, -width * 0.55, top, 0, top);
    ctx.bezierCurveTo(width * 0.55, top, width, base - r * 0.55, width, base);
    const scallop = (from, to) => ctx.quadraticCurveTo((from + to) / 2, base - r * 0.24, to, base);
    scallop(width, width / 3);
    scallop(width / 3, -width / 3);
    scallop(-width / 3, -width);
    ctx.closePath();
    ctx.fillStyle = UMBRELLA;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 2 * ratio;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    // Baleines.
    ctx.lineWidth = 1.2 * ratio;
    ctx.strokeStyle = UMBRELLA_DARK;
    ctx.beginPath();
    for (const side of [-1, 1]) {
        ctx.moveTo(0, top + ratio);
        ctx.quadraticCurveTo((side * width) / 3, top + r * 0.2, (side * width) / 3, base - ratio);
    }
    ctx.stroke();
    ctx.restore();
}
