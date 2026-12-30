// Dessin de l'ambiance météo sur un canevas 2D : lumière, voiles, brume,
// ombres de nuages, pluie, neige, éclairs — lecture et vidéo.
//
// Chaque goutte, flocon ou éclair est une FONCTION du temps de la vidéo
// (`time`, secondes), sans état ni hasard : une capture image par image, une
// pause ou un saut redonnent exactement la même image. Les tailles sont en
// pixels CSS × `ratio`, les nombres par surface CSS : la vidéo en haute
// résolution a la même densité que l'aperçu.
//
// Aucun DOM ici : `createCanvas(w, h)` est fourni par l'appelant (testable
// sous Node avec un faux contexte).

const NIGHT_RGB = '10, 16, 38';
const LIGHT_NIGHT_ALPHA = 0.52;
const LAMP_RADIUS = 150;

// Voile gris du ciel chargé : il fait aussi ressortir pluie et neige sur un
// fond de carte clair.
const GLOOM = { overcast: 0.1, drizzle: 0.12, rain: 0.18, heavy_rain: 0.26, thunder: 0.34, snow: 0.2 };
const GLOOM_RGB = '58, 72, 96';
// Gouttes et flocons par million de pixels CSS.
const RAIN = {
    drizzle: { count: 520, length: 0.5, speed: 0.6 },
    rain: { count: 900, length: 1, speed: 1 },
    heavy_rain: { count: 1500, length: 1.25, speed: 1.15 },
    thunder: { count: 1500, length: 1.25, speed: 1.15 },
};
const SNOW_COUNT = 760;
const MAX_ITEMS = 4000;
// Plans, du plus lointain au plus proche : [part, échelle, opacité].
const DEPTHS = [[0.45, 0.55, 0.45], [0.33, 0.78, 0.65], [0.22, 1, 0.85]];
const CLOUDS = { partly: { count: 6, alpha: 0.28, size: 0.4 }, overcast: { count: 9, alpha: 0.2, size: 0.55 } };
const LIGHTNING_PERIOD_S = 3.6;

// Hasard reproductible : nombre de [0, 1[ tiré de deux entiers.
export function noise(i, salt) {
    let h = Math.imul(i + 1, 374761393) ^ Math.imul(salt + 1, 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const wrap = (value, size) => ((value % size) + size) % size;

function sceneSize(ctx, ratio) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    return { w, h, area: (w * h) / (ratio * ratio) / 1e6 };
}

// --- Lumière -----------------------------------------------------------------

// Lumière du soleil bas, puis nuit. `nightAlpha` : voile de la nuit entre deux
// journées (parcours_play.mjs) — les deux ne s'additionnent pas. `head` :
// position du géocacheur, éclairé par sa lampe quand il cherche de nuit.
export function drawLight(ctx, light, { ratio = 1, nightAlpha = 0, head = null } = {}) {
    const { w, h } = sceneSize(ctx, ratio);
    const warm = light?.warm || 0;
    if (warm > 0) {
        // Plus fort du côté du soleil : à droite le matin, à gauche le soir.
        const gradient = ctx.createLinearGradient(light.east ? w : 0, 0, light.east ? 0 : w, h * 0.35);
        gradient.addColorStop(0, `rgba(255, 132, 44, ${(0.36 * warm).toFixed(3)})`);
        gradient.addColorStop(0.55, `rgba(255, 150, 80, ${(0.17 * warm).toFixed(3)})`);
        gradient.addColorStop(1, `rgba(214, 130, 150, ${(0.1 * warm).toFixed(3)})`);
        ctx.save();
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
    }
    const dark = light?.dark || 0;
    const alpha = Math.max(nightAlpha, LIGHT_NIGHT_ALPHA * dark);
    if (!(alpha > 0)) return;
    // Pas de lampe pendant la nuit entre deux journées : il dort.
    const lamp = head ? dark * Math.max(0, 1 - nightAlpha / LIGHT_NIGHT_ALPHA) : 0;
    ctx.save();
    if (lamp > 0.02) {
        const radius = LAMP_RADIUS * ratio;
        const veil = ctx.createRadialGradient(head[0], head[1], 0, head[0], head[1], radius);
        veil.addColorStop(0, `rgba(${NIGHT_RGB}, ${(alpha * (1 - 0.85 * lamp)).toFixed(3)})`);
        veil.addColorStop(0.45, `rgba(${NIGHT_RGB}, ${(alpha * (1 - 0.6 * lamp)).toFixed(3)})`);
        veil.addColorStop(1, `rgba(${NIGHT_RGB}, ${alpha.toFixed(3)})`);
        ctx.fillStyle = veil;
        ctx.fillRect(0, 0, w, h);
        const glow = ctx.createRadialGradient(head[0], head[1], 0, head[0], head[1], radius);
        glow.addColorStop(0, `rgba(255, 220, 140, ${(0.34 * lamp).toFixed(3)})`);
        glow.addColorStop(1, 'rgba(255, 220, 140, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(head[0] - radius, head[1] - radius, radius * 2, radius * 2);
    } else {
        ctx.fillStyle = `rgba(${NIGHT_RGB}, ${alpha.toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
}

// --- Sol : voile, ombres de nuages, brume, éclaboussures -----------------------

const SPRITE = 128;

// Tache aux bords fondus, peinte une fois par couleur.
export function createPuffs(createCanvas) {
    const sprites = new Map();
    return (rgb) => {
        if (!sprites.has(rgb)) {
            const canvas = createCanvas(SPRITE, SPRITE);
            const ctx = canvas.getContext('2d');
            const r = SPRITE / 2;
            const gradient = ctx.createRadialGradient(r, r, 0, r, r, r);
            gradient.addColorStop(0, `rgba(${rgb}, 1)`);
            gradient.addColorStop(0.45, `rgba(${rgb}, 0.62)`);
            gradient.addColorStop(0.75, `rgba(${rgb}, 0.18)`);
            gradient.addColorStop(1, `rgba(${rgb}, 0)`);
            ctx.fillStyle = gradient;
            ctx.fillRect(0, 0, SPRITE, SPRITE);
            sprites.set(rgb, canvas);
        }
        return sprites.get(rgb);
    };
}

// Taches poussées par le vent, réparties en cases décalées : jamais toutes au
// même endroit. `speed` en px CSS par seconde.
function drawPuffs(ctx, sprite, { count, alpha, size, flat, speed, salt }, time, ratio) {
    const { w, h } = sceneSize(ctx, ratio);
    ctx.save();
    ctx.globalAlpha *= Math.min(1, alpha);
    for (let i = 0; i < count; i++) {
        const pw = size * (0.75 + 0.6 * noise(i, salt)) * Math.max(w, h);
        const ph = pw * flat;
        const span = w + pw;
        const x = wrap(((i + noise(i, salt + 1)) / count) * span + speed * (0.7 + 0.6 * noise(i, salt + 2)) * time * ratio, span) - pw;
        // Hauteurs en deux rangs alternés, pour couvrir toute l'image.
        const y = ((i % 2) + noise(i, salt + 3)) * 0.5 * h - ph * 0.5;
        ctx.drawImage(sprite, x, y, pw, ph);
    }
    ctx.restore();
}

function drawSplashes(ctx, layer, spec, strength, time, ratio) {
    const { w, h, area } = sceneSize(ctx, ratio);
    const count = Math.min(300, Math.round(spec.count * area * 0.12 * strength));
    // Trois phases, une opacité par phase : trois tracés par image.
    const phases = [[], [], []];
    for (let i = 0; i < count; i++) {
        const period = 0.45 + 0.35 * noise(i, 40);
        const clock = time / period + noise(i, 41);
        const turn = Math.floor(clock);
        const age = clock - turn;
        const salt = 50 + layer.seed * 7;
        phases[Math.min(2, Math.floor(age * 3))].push([
            noise(i + turn * 101, salt) * w, noise(i + turn * 101, salt + 1) * h, (1 + 3 * age) * ratio]);
    }
    ctx.save();
    ctx.lineWidth = 1.1 * ratio;
    const base = ctx.globalAlpha * layer.weight;
    phases.forEach((items, phase) => {
        ctx.globalAlpha = base * [0.6, 0.42, 0.2][phase];
        ctx.strokeStyle = 'rgb(70, 104, 156)';
        ctx.beginPath();
        for (const [x, y, r] of items) {
            ctx.moveTo(x + r, y);
            ctx.ellipse(x, y, r, r * 0.6, 0, 0, Math.PI * 2);
        }
        ctx.stroke();
    });
    ctx.restore();
}

// Sous le géocacheur : ce qui touche la carte.
export function drawGround(ctx, layers, { ratio = 1, strength = 1, time = 0, still = false, puff }) {
    const { w, h } = sceneSize(ctx, ratio);
    for (const layer of layers) {
        const { sky, weight } = layer;
        const gloom = (GLOOM[sky] || 0) * weight * strength;
        if (gloom > 0) {
            ctx.save();
            ctx.fillStyle = `rgba(${GLOOM_RGB}, ${Math.min(0.5, gloom).toFixed(3)})`;
            ctx.fillRect(0, 0, w, h);
            ctx.restore();
        }
        const drift = Math.abs(layer.wind) < 4 ? 10 : Math.max(-60, Math.min(60, layer.wind * 1.6));
        const clouds = CLOUDS[sky];
        if (clouds) {
            drawPuffs(ctx, puff('24, 34, 56'), {
                count: clouds.count, alpha: clouds.alpha * weight * strength, size: clouds.size, flat: 0.55, speed: drift, salt: 10 + layer.seed,
            }, time, ratio);
        }
        if (sky === 'fog') {
            ctx.save();
            ctx.fillStyle = `rgba(236, 240, 244, ${Math.min(0.6, 0.26 * weight * strength).toFixed(3)})`;
            ctx.fillRect(0, 0, w, h);
            ctx.restore();
            drawPuffs(ctx, puff('244, 246, 249'), {
                count: 11, alpha: 0.5 * weight * strength, size: 0.6, flat: 0.42, speed: drift * 0.6, salt: 20 + layer.seed,
            }, time, ratio);
        }
        if (RAIN[sky] && !still) drawSplashes(ctx, layer, RAIN[sky], strength, time, ratio);
    }
}

// --- Air : pluie, neige, éclairs -------------------------------------------------

function drawRain(ctx, layer, spec, strength, time, ratio) {
    const { w, h, area } = sceneSize(ctx, ratio);
    const total = Math.min(MAX_ITEMS, Math.round(spec.count * area * strength));
    // Vent réel (composante est-ouest) : la pluie penche de son côté.
    const slant = Math.max(-0.7, Math.min(0.7, layer.wind / 55)) || 0.05;
    let index = 0;
    ctx.save();
    ctx.lineCap = 'round';
    const base = ctx.globalAlpha * layer.weight;
    for (const [share, scale, alpha] of DEPTHS) {
        const count = Math.round(total * share);
        const length = 24 * spec.length * scale * ratio;
        const speed = 1050 * spec.speed * scale * ratio;
        const spanX = w + 2 * length;
        const spanY = h + 2 * length;
        ctx.beginPath();
        for (let k = 0; k < count; k++, index++) {
            const v = speed * (0.85 + 0.3 * noise(index, 1));
            const x = wrap(noise(index, 2 + layer.seed) * spanX + slant * v * time, spanX) - length;
            const y = wrap(noise(index, 3 + layer.seed) * spanY + v * time, spanY) - length;
            ctx.moveTo(x, y);
            ctx.lineTo(x - slant * length, y - length);
        }
        // Bleu ardoise pour les fonds clairs, cœur clair pour les sombres.
        ctx.globalAlpha = base * alpha * 0.62;
        ctx.strokeStyle = 'rgb(62, 96, 150)';
        ctx.lineWidth = 1.7 * scale * ratio;
        ctx.stroke();
        ctx.globalAlpha = base * alpha * 0.6;
        ctx.strokeStyle = 'rgb(222, 234, 250)';
        ctx.lineWidth = 0.7 * scale * ratio;
        ctx.stroke();
    }
    ctx.restore();
    return index;
}

function drawSnow(ctx, layer, strength, time, ratio) {
    const { w, h, area } = sceneSize(ctx, ratio);
    const total = Math.min(MAX_ITEMS, Math.round(SNOW_COUNT * area * strength));
    const wind = Math.max(-90, Math.min(90, layer.wind * 2.2));
    let index = 0;
    ctx.save();
    const base = ctx.globalAlpha * layer.weight;
    for (const [share, scale, alpha] of DEPTHS) {
        const count = Math.round(total * share);
        const flakes = [];
        for (let k = 0; k < count; k++, index++) {
            const r = (1.6 + 1.9 * noise(index, 1)) * scale * ratio;
            const margin = 30 * ratio;
            const fall = (55 + 45 * noise(index, 4)) * scale * ratio;
            const sway = Math.sin(time * (0.6 + 0.8 * noise(index, 5)) + noise(index, 6) * 6.28) * 14 * scale * ratio;
            const x = wrap(noise(index, 2 + layer.seed) * (w + 2 * margin) + wind * scale * ratio * time, w + 2 * margin) - margin + sway;
            const y = wrap(noise(index, 3 + layer.seed) * (h + 2 * margin) + fall * time, h + 2 * margin) - margin;
            flakes.push([x, y, r]);
        }
        // Ourlet sombre : un flocon blanc se perdrait sur une carte claire.
        for (const [grow, color, a] of [[0.9 * ratio, 'rgb(74, 96, 130)', 0.42], [0, 'rgb(255, 255, 255)', 1]]) {
            ctx.globalAlpha = base * alpha * a;
            ctx.fillStyle = color;
            ctx.beginPath();
            for (const [x, y, r] of flakes) {
                ctx.moveTo(x + r + grow, y);
                ctx.arc(x, y, r + grow, 0, Math.PI * 2);
            }
            ctx.fill();
        }
    }
    ctx.restore();
    return index;
}

// Éclair à `time` : { flash (0 à 1), strike, age } ou null. Deux pulsations
// au plus toutes les 3,6 s, bien sous le seuil gênant (trois par seconde).
export function lightningAt(time, seed = 0) {
    const strike = Math.floor(time / LIGHTNING_PERIOD_S);
    if (noise(strike, 70 + seed) > 0.8) return null;
    const age = time - (strike + 0.5 * noise(strike, 71 + seed)) * LIGHTNING_PERIOD_S;
    if (age < 0 || age > 0.7) return null;
    const flash = age < 0.07 ? 1 : (age < 0.15 ? 0.25 : 0.75 * (1 - (age - 0.15) / 0.55));
    return { flash, strike, age };
}

// Ligne brisée d'un éclair, penchée de `lean`. Renvoie le point d'où part
// sa branche.
function boltPath(ctx, x, y, toY, step, salt, lean = 0) {
    ctx.moveTo(x, y);
    let i = 0;
    let fork = [x, y];
    const forkY = y + (toY - y) * 0.45;
    while (y < toY) {
        if (y < forkY) fork = [x, y];
        x += ((noise(i, salt) - 0.5) * 2.6 + lean) * step;
        y += step * (0.6 + 0.6 * noise(i, salt + 1));
        ctx.lineTo(x, y);
        i++;
    }
    return fork;
}

function drawLightning(ctx, layer, bolt, strength, ratio) {
    const { w, h } = sceneSize(ctx, ratio);
    ctx.save();
    const base = ctx.globalAlpha * layer.weight;
    ctx.fillStyle = `rgba(226, 234, 255, ${(0.36 * Math.min(1.2, strength) * bolt.flash).toFixed(3)})`;
    ctx.globalAlpha = base;
    ctx.fillRect(0, 0, w, h);
    if (bolt.age < 0.32) {
        const salt = 80 + bolt.strike * 3;
        const x = (0.12 + 0.76 * noise(bolt.strike, 72)) * w;
        const toY = (0.28 + 0.34 * noise(bolt.strike, 73)) * h;
        const step = 15 * ratio;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        const fork = boltPath(ctx, x, -step, toY, step, salt);
        boltPath(ctx, fork[0], fork[1], (fork[1] + toY) / 2 + step, step * 0.8, salt + 200, noise(bolt.strike, 74) < 0.5 ? -1 : 1);
        for (const [width, color, alpha] of [[11, 'rgb(150, 176, 255)', 0.28], [5, 'rgb(196, 210, 255)', 0.5], [2.2, 'rgb(255, 255, 255)', 1]]) {
            ctx.globalAlpha = base * alpha * (bolt.age < 0.15 ? 1 : 1 - (bolt.age - 0.15) / 0.17);
            ctx.strokeStyle = color;
            ctx.lineWidth = width * ratio;
            ctx.stroke();
        }
    }
    ctx.restore();
}

// Par-dessus le géocacheur : ce qui tombe. `still` (mouvement réduit) : pluie
// et neige figées, sans éclair. Renvoie { items, flash } pour le relevé.
export function drawAir(ctx, layers, { ratio = 1, strength = 1, time = 0, still = false }) {
    let items = 0;
    let flash = 0;
    for (const layer of layers) {
        if (RAIN[layer.sky]) items += drawRain(ctx, layer, RAIN[layer.sky], strength, time, ratio);
        else if (layer.sky === 'snow') items += drawSnow(ctx, layer, strength, time, ratio);
        if (layer.sky === 'thunder' && !still) {
            const bolt = lightningAt(time, layer.seed);
            if (bolt) {
                drawLightning(ctx, layer, bolt, strength, ratio);
                flash = Math.max(flash, bolt.flash * layer.weight);
            }
        }
    }
    return { items, flash };
}
