// Dessin de la météo d'un parcours sur un canevas 2D : icône du temps et
// pastille (icône + température) de la lecture et de la vidéo.
//
// Aucun DOM ici : la police de la page est fournie par l'appelant (testable
// sous Node avec un faux contexte).
import { infoColors, infoFontFamily } from './parcours_info_draw.mjs';

const SUN = '#f59e0b';
const MOON = '#8ea2c9';
const CLOUD = '#94a3b8';
const DARK_CLOUD = '#64748b';
const RAIN = '#3b82f6';
const SNOW = '#7dbce8';
const BOLT = '#f59e0b';

function sun(ctx, x, y, r) {
    ctx.fillStyle = SUN;
    ctx.strokeStyle = SUN;
    ctx.lineWidth = r * 0.24;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.58, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.moveTo(x + Math.cos(a) * r * 0.84, y + Math.sin(a) * r * 0.84);
        ctx.lineTo(x + Math.cos(a) * r * 1.12, y + Math.sin(a) * r * 1.12);
    }
    ctx.stroke();
}

function moon(ctx, x, y, r) {
    // Croissant : le grand arc, puis le retour par un arc plus plat.
    ctx.fillStyle = MOON;
    ctx.beginPath();
    ctx.arc(x, y, r * 0.86, -Math.PI * 0.35, Math.PI * 0.85, false);
    ctx.quadraticCurveTo(x + r * 0.3, y + r * 0.2, x + r * 0.86 * Math.cos(-Math.PI * 0.35), y + r * 0.86 * Math.sin(-Math.PI * 0.35));
    ctx.fill();
}

// Nuage de largeur 2r environ, centré sur (x, y).
function cloud(ctx, x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x - r * 0.5, y + r * 0.12, r * 0.4, 0, Math.PI * 2);
    ctx.arc(x + r * 0.52, y + r * 0.14, r * 0.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + r * 0.02, y - r * 0.16, r * 0.54, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(x - r * 0.5, y + r * 0.02, r * 1.02, r * 0.5);
}

function drops(ctx, x, y, r, count, slant = 0.16) {
    ctx.strokeStyle = RAIN;
    ctx.lineWidth = r * 0.17;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
        const dx = (i - (count - 1) / 2) * r * 0.46;
        ctx.moveTo(x + dx + r * slant, y);
        ctx.lineTo(x + dx - r * slant, y + r * 0.42);
    }
    ctx.stroke();
}

// Icône d'un temps, centrée sur (x, y), dans un carré de côté `size`.
export function drawSky(ctx, sky, night, x, y, size) {
    const r = size / 2;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    switch (sky) {
    case 'clear':
        (night ? moon : sun)(ctx, x, y, r * 0.86);
        break;
    case 'partly':
        (night ? moon : sun)(ctx, x + r * 0.3, y - r * 0.3, r * 0.56);
        cloud(ctx, x - r * 0.1, y + r * 0.26, r * 0.78, CLOUD);
        break;
    case 'overcast':
        cloud(ctx, x + r * 0.28, y - r * 0.26, r * 0.6, DARK_CLOUD);
        cloud(ctx, x - r * 0.08, y + r * 0.14, r * 0.86, CLOUD);
        break;
    case 'fog':
        ctx.strokeStyle = CLOUD;
        ctx.lineWidth = r * 0.2;
        ctx.beginPath();
        [[-0.7, 0.45, -0.5], [-0.45, 0.8, -0.1], [-0.8, 0.5, 0.3], [-0.4, 0.7, 0.7]].forEach(([a, b, dy]) => {
            ctx.moveTo(x + a * r, y + dy * r);
            ctx.lineTo(x + b * r, y + dy * r);
        });
        ctx.stroke();
        break;
    case 'drizzle':
        cloud(ctx, x, y - r * 0.22, r * 0.86, CLOUD);
        drops(ctx, x, y + r * 0.48, r * 0.8, 2);
        break;
    case 'rain':
        cloud(ctx, x, y - r * 0.22, r * 0.86, CLOUD);
        drops(ctx, x, y + r * 0.46, r, 3);
        break;
    case 'heavy_rain':
        cloud(ctx, x, y - r * 0.26, r * 0.9, DARK_CLOUD);
        drops(ctx, x, y + r * 0.42, r * 1.1, 4, 0.22);
        break;
    case 'snow':
        cloud(ctx, x, y - r * 0.22, r * 0.86, CLOUD);
        ctx.fillStyle = SNOW;
        [[-0.42, 0.56], [0.02, 0.8], [0.44, 0.56]].forEach(([dx, dy]) => {
            ctx.beginPath();
            ctx.arc(x + dx * r, y + dy * r, r * 0.13, 0, Math.PI * 2);
            ctx.fill();
        });
        break;
    case 'thunder':
        cloud(ctx, x, y - r * 0.26, r * 0.9, DARK_CLOUD);
        ctx.fillStyle = BOLT;
        ctx.beginPath();
        [[0.12, 0.1], [-0.3, 0.62], [-0.02, 0.62], [-0.14, 1], [0.32, 0.44], [0.04, 0.44]].forEach(([dx, dy], i) => {
            if (i) ctx.lineTo(x + dx * r, y + dy * r);
            else ctx.moveTo(x + dx * r, y + dy * r);
        });
        ctx.closePath();
        ctx.fill();
        break;
    default:
        break;
    }
    ctx.restore();
}

function temperatureText(temp) {
    return temp === null || temp === undefined ? '' : `${temp}°`.replace('-', '−');
}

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
