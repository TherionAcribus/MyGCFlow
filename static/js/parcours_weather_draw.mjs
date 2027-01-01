// Dessin de la météo d'un parcours sur un canevas 2D : pastille (icône +
// température), légende du trait aux températures et parapluie du
// géocacheur, dans la lecture et la vidéo.
//
// Aucun DOM ici : la police de la page est fournie par l'appelant (testable
// sous Node avec un faux contexte).
import { infoColors, infoFontFamily } from './parcours_info_draw.mjs';
import { drawSky, temperatureText } from './parcours_sky_draw.mjs';
import { TEMPERATURE_SCALE } from './parcours_style.mjs';
import { normalizeTemperatureUnit, toDisplayUnit } from './parcours_weather.mjs';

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

// --- Légende du trait coloré par température -------------------------------
//
// Carte arrondie au même aspect que la pastille : titre et température du
// moment, dégradé de l'échelle fixe, bornes aux extrémités. La mesure est
// séparée du dessin pour que la lecture place la carte à l'écart des autres
// cartouches.
export function temperatureLegendLayout(ctx, look, { ratio = 1, pageFamily = null, title = 'Température', temp = null, unit = 'c' } = {}) {
    if (!ctx) return null;
    unit = normalizeTemperatureUnit(unit);
    const family = infoFontFamily(look?.font || 'sans', pageFamily);
    const fonts = {
        title: `600 ${Math.round(12 * ratio)}px ${family}`,
        label: `400 ${Math.round(9 * ratio)}px ${family}`,
    };
    // L'échelle de couleur et le curseur restent en °C ; seuls les textes
    // sont convertis. « −88° » garde assez de largeur en Fahrenheit (trois
    // chiffres, comme 140°).
    const low = TEMPERATURE_SCALE[0][0];
    const high = TEMPERATURE_SCALE[TEMPERATURE_SCALE.length - 1][0];
    const lowText = temperatureText(toDisplayUnit(low, unit));
    const highText = temperatureText(toDisplayUnit(high, unit));
    const tempText = temperatureText(toDisplayUnit(temp, unit));
    ctx.save();
    ctx.font = fonts.title;
    const titleW = ctx.measureText(title).width;
    // Comme la pastille : la largeur réservée à la valeur est celle de
    // « −88° », qu'il y ait ou non un relevé — la carte ne respire pas.
    const tempW = ctx.measureText('−88°').width;
    ctx.font = fonts.label;
    const lowW = ctx.measureText(lowText).width;
    const highW = ctx.measureText(highText).width;
    ctx.restore();
    const padX = 10 * ratio;
    const padY = 8 * ratio;
    const barH = Math.max(4, 7 * ratio);
    const titleTempGap = 8 * ratio;
    // Deux bornes sous la barre, sans se toucher ; le titre peut élargir la
    // carte (traduction plus longue), la barre suit toute sa largeur utile.
    const contentW = Math.max(120 * ratio, titleW + titleTempGap + tempW, lowW + highW + 12 * ratio);
    const titleY = padY + 6 * ratio;
    const barY = padY + 15 * ratio;
    const labelY = barY + barH + 7 * ratio;
    return {
        ratio, title, low, high, unit, lowText, highText, tempText, tempW, fonts,
        w: Math.ceil(contentW + padX * 2),
        h: Math.ceil(labelY + 7 * ratio),
        padX,
        bar: { x: padX, y: barY, w: contentW, h: barH, radius: barH / 2 },
        titleX: padX,
        tempX: padX + contentW,
        titleY,
        labelY,
    };
}

function roundRectPath(ctx, x, y, w, h, radius) {
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, radius);
    else ctx.rect(x, y, w, h);
}

// `temp` : température courante, finie ou non. Hors échelle, le curseur est
// écrêté à une borne comme la couleur du trait ; sans relevé, la légende
// reste affichée sans curseur.
export function drawTemperatureLegend(ctx, layout, look, x, y, { temp = null, alpha = 1 } = {}) {
    if (!layout || !(alpha > 0)) return;
    const colors = infoColors('card', {
        textColor: look.textColor, backgroundColor: look.backgroundColor,
        backgroundOpacity: Math.max(60, look.backgroundOpacity), accent: look.accent,
    });
    const { w, h, ratio, bar } = layout;
    ctx.save();
    ctx.globalAlpha *= alpha;
    // Carte arrondie, ombre comme la pastille météo.
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
    ctx.shadowBlur = 6 * ratio;
    ctx.shadowOffsetY = 1.5 * ratio;
    ctx.fillStyle = colors.fill;
    roundRectPath(ctx, x, y, w, h, 12 * ratio);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = colors.text;
    ctx.font = layout.fonts.title;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(layout.title, x + layout.titleX, y + layout.titleY);
    if (Number.isFinite(temp)) {
        ctx.textAlign = 'right';
        // `temp` reste en °C : convertir ici plutôt que réutiliser le texte de
        // mesure, car l'appelant peut redessiner une même géométrie avec une
        // autre valeur courante.
        ctx.fillText(temperatureText(toDisplayUnit(temp, layout.unit)), x + layout.tempX, y + layout.titleY);
    }

    // Dégradé exact de l'échelle du trait, bornes comprises.
    const gradient = ctx.createLinearGradient(x + bar.x, y + bar.y, x + bar.x + bar.w, y + bar.y);
    for (const [at, color] of TEMPERATURE_SCALE) {
        gradient.addColorStop((at - layout.low) / (layout.high - layout.low), color);
    }
    roundRectPath(ctx, x + bar.x, y + bar.y, bar.w, bar.h, bar.radius);
    ctx.fillStyle = gradient;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.lineWidth = Math.max(1, 0.8 * ratio);
    ctx.stroke();

    ctx.fillStyle = colors.muted;
    ctx.font = layout.fonts.label;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(layout.lowText, x + bar.x, y + layout.labelY);
    ctx.textAlign = 'right';
    ctx.fillText(layout.highText, x + bar.x + bar.w, y + layout.labelY);

    if (Number.isFinite(temp)) {
        const clamped = Math.max(layout.low, Math.min(layout.high, temp));
        const at = (clamped - layout.low) / (layout.high - layout.low);
        const cx = x + bar.x + bar.w * at;
        const cy = y + bar.y + bar.h / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 4.2 * ratio, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.58)';
        ctx.lineWidth = Math.max(1, 1.2 * ratio);
        ctx.stroke();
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
