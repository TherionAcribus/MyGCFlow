// Météo d'un parcours (docs/parcours.md, « Météo ») : du relevé heure par
// heure du serveur (parcours_weather.py) au temps qu'il fait à une étape, au
// résumé d'une journée et à la pastille de la lecture.
//
// Le résumé d'une journée ne porte que sur les heures du parcours, lues à la
// position du voyageur comme la pastille : une averse à 4 h du matin n'en
// fait pas une journée de pluie. Les corrections
// de l'utilisateur (par journée et moment, ou par étape pendant sa visite)
// priment sur le relevé.
//
// Module pur (aucun DOM) : testé par node --test.
import { AMBIENCES, ambienceAt, sunPosition } from './parcours_ambience.mjs';
import { CONFIDENCE_ANCHORED } from './parcours_reconstruct.mjs';
import { headAt, isFlight, legIndexAt, legQuantumAtProgress, legTravelMode, pointOnLeg, reachedIndex, stateAt } from './parcours_timeline.mjs';

export const SKIES = Object.freeze(['clear', 'partly', 'overcast', 'fog', 'drizzle', 'rain', 'heavy_rain', 'snow', 'thunder']);
export const WET_SKIES = Object.freeze(['drizzle', 'rain', 'heavy_rain', 'snow', 'thunder']);
// Familles du bilan du voyage : les intensités de pluie ne s'y dispersent
// plus, chaque ciel exact compte dans exactement une famille.
const SKY_FAMILIES = Object.freeze({
    clear: 'fair', partly: 'fair',
    overcast: 'gray', fog: 'gray',
    drizzle: 'rain', rain: 'rain', heavy_rain: 'rain', thunder: 'rain',
    snow: 'snow',
});
export const WEATHER_SLOTS = Object.freeze(['morning', 'afternoon', 'evening']);
export const WEATHER_BADGES = Object.freeze(['top_left', 'top_right', 'bottom_left', 'bottom_right', 'none']);

// Refroidissement moyen de l'air avec l'altitude (°C par mètre).
const LAPSE_RATE = 0.0065;
// Sous ce cumul (mm sur l'heure), une « bruine » du modèle ne se voit pas :
// le ciel est décrit par ses nuages.
const WET_MIN_MM = 0.2;
const HEAVY_MM = 4;
// Un relevé d'une autre heure ne vaut plus au-delà (minutes).
const MAX_GAP_MIN = 90;

// --- Unité de température ---------------------------------------------------
//
// Tout le module calcule en degrés Celsius : relevés, corrections stockées,
// interpolation, couleur du trait. La préférence globale `temperature_unit`
// ne sert qu'aux frontières (affichage et saisie). La conversion est arrondie
// à l'entier dans les deux sens ; un aller-retour peut donc différer d'un
// degré Celsius, ce qui est documenté et sans conséquence pour une correction
// saisie à la main.
export function normalizeTemperatureUnit(unit) {
    return unit === 'f' ? 'f' : 'c';
}

// °C → unité d'affichage, arrondi à l'entier (+0 : pas de « −0° »).
export function toDisplayUnit(celsius, unit = 'c') {
    if (!Number.isFinite(celsius)) return null;
    const value = normalizeTemperatureUnit(unit) === 'f' ? celsius * 9 / 5 + 32 : celsius;
    return Math.round(value) + 0;
}

// Valeur saisie dans l'unité d'affichage → °C arrondis, pour stockage.
export function fromDisplayUnit(value, unit = 'c') {
    if (!Number.isFinite(value)) return null;
    const celsius = normalizeTemperatureUnit(unit) === 'f' ? (value - 32) * 5 / 9 : value;
    return Math.round(celsius) + 0;
}

// Bornes de saisie dans l'unité affichée : −60…60 °C ≡ −76…140 °F.
export function temperatureInputRange(unit = 'c') {
    return normalizeTemperatureUnit(unit) === 'f' ? { min: -76, max: 140 } : { min: -60, max: 60 };
}

const degreesText = (value) => String(value).replace('-', '−');

// « 24° », « 14 → 24° » dans l'unité demandée, avec le vrai signe moins.
export function temperatureRangeText(min, max, unit = 'c') {
    const high = toDisplayUnit(max, unit);
    if (high === null) return '';
    const low = toDisplayUnit(min, unit) ?? high;
    return low === high ? `${degreesText(high)}°` : `${degreesText(low)} → ${degreesText(high)}°`;
}

export const WEATHER_APPEARANCE_DEFAULTS = Object.freeze({
    badge: WEATHER_BADGES[0],
    ambience: 'normal',
    light: true,
    umbrella: true,
});

// Préférence globale `weather_appearance` : quatre clés validées une à une,
// repli individuel sur le défaut. Contrairement aux réglages d'un parcours —
// historiquement permissifs (`light` faux seulement si strictement `false`) —
// les bascules de la préférence doivent être de vrais booléens.
export function normalizeWeatherAppearance(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
        badge: WEATHER_BADGES.includes(o.badge) ? o.badge : WEATHER_APPEARANCE_DEFAULTS.badge,
        ambience: AMBIENCES.includes(o.ambience) ? o.ambience : WEATHER_APPEARANCE_DEFAULTS.ambience,
        light: typeof o.light === 'boolean' ? o.light : WEATHER_APPEARANCE_DEFAULTS.light,
        umbrella: typeof o.umbrella === 'boolean' ? o.umbrella : WEATHER_APPEARANCE_DEFAULTS.umbrella,
    };
}

export function normalizeWeatherSettings(raw) {
    const o = raw && typeof raw === 'object' ? raw : {};
    return {
        enabled: o.enabled === true,
        badge: WEATHER_BADGES.includes(o.badge) ? o.badge : WEATHER_BADGES[0],
        ambience: AMBIENCES.includes(o.ambience) ? o.ambience : 'normal',
        light: o.light !== false,
        umbrella: o.umbrella !== false,
        fixes: o.fixes && typeof o.fixes === 'object' && !Array.isArray(o.fixes) ? o.fixes : {},
        stop_fixes: o.stop_fixes && typeof o.stop_fixes === 'object' && !Array.isArray(o.stop_fixes) ? o.stop_fixes : {},
    };
}

export function slotOf(minutes) {
    return minutes < 12 * 60 ? 'morning' : (minutes < 18 * 60 ? 'afternoon' : 'evening');
}

// Corrections avec celle d'une journée et d'un moment remplacée : `patch`
// { sky?, temp? } — null efface la valeur. Renvoie un nouvel objet, sans
// journée ni moment vide.
export function withFix(fixes, date, slot, patch) {
    const day = { ...(fixes?.[date] || {}) };
    const fix = { ...(day[slot] || {}) };
    for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === undefined) delete fix[key];
        else fix[key] = value;
    }
    if (Object.keys(fix).length) day[slot] = fix;
    else delete day[slot];
    const out = { ...(fixes || {}) };
    if (Object.keys(day).length) out[date] = day;
    else delete out[date];
    return out;
}

// Corrections d'étapes avec celle d'une étape remplacée : `patch`
// { sky?, temp? } — null efface la valeur. Renvoie un nouvel objet, sans
// entrée vide (miroir de withFix, la clé étant celle de l'étape).
export function withStopFix(stopFixes, stopKey, patch) {
    const fix = { ...(stopFixes?.[stopKey] || {}) };
    for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === undefined) delete fix[key];
        else fix[key] = value;
    }
    const out = { ...(stopFixes || {}) };
    if (Object.keys(fix).length) out[stopKey] = fix;
    else delete out[stopKey];
    return out;
}

function dayUtc(iso) {
    const [y, m, d] = String(iso).split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 1000;
}

// Formateur de l'heure murale d'un fuseau nommé, null s'il est vide ou
// inconnu du navigateur.
function zoneFormat(timeZone) {
    if (!timeZone) return null;
    try {
        return new Intl.DateTimeFormat('en-GB', {
            timeZone, hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
        });
    } catch (_) { return null; }
}

// Minutes locales (depuis minuit de `date`) de chaque instant du relevé. Le
// nom du fuseau donne le vrai décalage à cette date ; `offset`, celui du jour
// de la demande, ne sert que de repli (fuseau inconnu du navigateur).
export function localMinutes(cell, date) {
    const base = dayUtc(date);
    const format = zoneFormat(cell.timezone);
    return cell.time.map((seconds) => {
        if (!format) return (seconds + (cell.offset || 0) - base) / 60;
        const p = Object.fromEntries(format.formatToParts(new Date(seconds * 1000)).map(({ type, value }) => [type, Number(value)]));
        return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 1000 - base) / 60;
    });
}

// Minutes d'avance du fuseau nommé sur UTC, À LA DATE donnée — évaluées à
// midi UTC de ce jour : le vrai décalage de cette date (heure d'été
// comprise), pas celui d'aujourd'hui. null si le nom est vide, la date
// illisible ou le fuseau inconnu du navigateur. Sert à comparer le fuseau
// du lieu (celui du relevé) au décalage résolu du parcours. Mémoïsée par
// (fuseau, date) : les journées d'un parcours ne comptent que quelques
// fuseaux, l'évaluation Intl n'est refaite qu'une fois par couple.
const zoneOffsetMemo = new Map();
export function zoneOffsetMinutes(timeZone, date) {
    const key = `${timeZone}|${date}`;
    if (zoneOffsetMemo.has(key)) return zoneOffsetMemo.get(key);
    let value = null;
    const format = zoneFormat(timeZone);
    const base = dayUtc(date);
    if (format && Number.isFinite(base)) {
        const noon = base + 12 * 3600;
        const p = Object.fromEntries(format.formatToParts(new Date(noon * 1000)).map(({ type, value: part }) => [type, Number(part)]));
        value = (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 1000 - noon) / 60;
    }
    zoneOffsetMemo.set(key, value);
    return value;
}

const minutesMemo = new WeakMap();
function minutesOf(cell, date) {
    let byDate = minutesMemo.get(cell);
    if (!byDate) minutesMemo.set(cell, byDate = new Map());
    if (!byDate.has(date)) byDate.set(date, localMinutes(cell, date));
    return byDate.get(date);
}

// Ciel d'une heure sèche, d'après sa nébulosité (%).
function drySky(cloud) {
    if (!Number.isFinite(cloud)) return null;
    return cloud <= 25 ? 'clear' : (cloud <= 70 ? 'partly' : 'overcast');
}

// Précipitation d'une heure (code WMO, cumuls), null si elle est sèche.
export function wetSky(code, precip, snow) {
    if (code >= 95) return 'thunder';
    const wet = (code >= 51 && code <= 67) || (code >= 71 && code <= 86);
    if (!wet) return null;
    if ((code >= 71 && code <= 77) || code >= 85) return snow > 0 || precip >= WET_MIN_MM ? 'snow' : null;
    if (Number.isFinite(precip) && precip < WET_MIN_MM) return null;
    if (precip >= HEAVY_MM || code === 65 || code === 82) return 'heavy_rain';
    return code <= 57 ? 'drizzle' : 'rain';
}

// Temps à `minutes` (depuis minuit, heure locale) d'une journée :
// { sky, temp, night, wind, windSpeed, precip, precipHour, utc }, null sans
// relevé à cette heure. `wind` : vent d'ouest en est (km/h, négatif dans
// l'autre sens), pour pencher la pluie ; `windSpeed` : sa vitesse réelle.
// `utc` : l'instant, en temps Unix, d'où se déduit la hauteur du soleil.
// `altitude` : celle de l'étape, la température du relevé valant pour
// `cell.elevation`.
// Les précipitations d'un relevé couvrent l'heure qui le PRÉCÈDE : à 14:20,
// la pluie se lit sur 15:00 ; température et nuages valent à l'instant.
// `precipHour` identifie ce relevé horaire : échantillonné plusieurs fois
// dans un résumé, il ne doit compter qu'une fois.
export function weatherAt(cell, date, minutes, altitude = null) {
    if (!cell?.time?.length || !Number.isFinite(minutes)) return null;
    const at = minutesOf(cell, date);
    let next = at.findIndex((m) => m >= minutes);
    if (next < 0) next = at.length - 1;
    const prev = Math.max(0, at[next] <= minutes ? next : next - 1);
    const near = Math.abs(at[prev] - minutes) <= Math.abs(at[next] - minutes) ? prev : next;
    if (Math.abs(at[near] - minutes) > MAX_GAP_MIN) return null;
    let temp = null;
    const a = cell.temp[prev];
    const b = cell.temp[next];
    if (Number.isFinite(a) && Number.isFinite(b)) {
        const span = at[next] - at[prev];
        const f = span > 0 ? Math.min(1, Math.max(0, (minutes - at[prev]) / span)) : 0;
        temp = a + (b - a) * f;
        if (Number.isFinite(altitude) && Number.isFinite(cell.elevation)) temp += (cell.elevation - altitude) * LAPSE_RATE;
    }
    const code = cell.code[near];
    const sky = wetSky(cell.code[next], cell.precip[next], cell.snow[next])
        || (code === 45 || code === 48 ? 'fog' : drySky(cell.cloud[near]));
    if (sky === null && temp === null) return null;
    const seconds = cell.time[prev] + (minutes - at[prev]) * 60;
    const night = Number.isFinite(cell.sunrise) && cell.sunset > cell.sunrise
        ? seconds < cell.sunrise || seconds > cell.sunset
        : cell.isDay?.[near] === 0;
    const wind = cell.wind?.[near];
    const from = cell.windDir?.[near];
    const precip = cell.precip?.[next];
    return {
        sky, temp, night, utc: seconds,
        wind: Number.isFinite(wind) && Number.isFinite(from) ? -Math.sin((from * Math.PI) / 180) * wind + 0 : 0,
        windSpeed: Number.isFinite(wind) ? wind + 0 : null,
        precip: Number.isFinite(precip) ? precip : null,
        precipHour: cell.time[next],
    };
}

// Rampe du glissement en douceur aux bornes des créneaux (minutes) : une
// correction de température ne saute plus à midi ou à 18 h mais glisse du
// mesuré vers la valeur corrigée. Une heure : assez longue pour ne plus se
// voir comme un saut, assez courte pour laisser un plateau au cœur du
// créneau le plus court (six heures).
export const SLOT_RAMP_MIN = 60;
const NOON_MIN = 12 * 60;
const EVENING_MIN = 18 * 60;
const DAY_MIN = 24 * 60;

// Bornes de chaque créneau : [minutes de la borne, créneau voisin de la même
// date]. Minuit n'a pas de voisin : de l'autre côté c'est une AUTRE date,
// dont la correction n'est jamais regardée — la borne y est toujours simple.
const SLOT_BOUNDS = Object.freeze({
    morning: Object.freeze([[0, null], [NOON_MIN, 'afternoon']]),
    afternoon: Object.freeze([[NOON_MIN, 'morning'], [EVENING_MIN, 'evening']]),
    evening: Object.freeze([[EVENING_MIN, 'afternoon'], [DAY_MIN, null]]),
});

// Température corrigée du moment, glissée aux bornes de son créneau.
// `corrected` : la correction du créneau de `minutes` ; `measured` : le
// mesuré à l'instant (déjà ramené à l'altitude par weatherAt — l'interaction
// est celle d'avant le lissage : la correction s'y substitue, le mesuré y
// reste ce qu'il était). Trois configurations à chaque borne :
// — les deux côtés corrigés : zone centrée sur la borne [borne − rampe,
//   borne + rampe], interpolation linéaire d'une correction à l'autre, SANS
//   jamais passer par le mesuré (y revenir à la borne exacte serait un pic
//   parasite — c'est lui qu'on corrige) ; aux extrémités, raccord exact
//   avec les plateaux des deux corrections ;
// — un seul côté corrigé (et minuit, toujours) : rampe à l'intérieur du
//   créneau corrigé seulement — poids 0 à la borne (le mesuré, ce que vaut
//   l'autre côté : continuité exacte), 1 à une rampe à l'intérieur ;
// — cœur des créneaux : correction à plein, comme avant.
// Sans mesuré, la rampe d'un côté seul n'a rien à quoi se raccorder : la
// correction vaut à plat (l'autre côté n'a pas de température non plus) ;
// la zone centrée, elle, n'a pas besoin du mesuré et glisse quand même.
function smoothedSlotTemp(dayFixes, minutes, slot, corrected, measured) {
    for (const [boundary, neighbor] of SLOT_BOUNDS[slot]) {
        const neighborTemp = neighbor ? dayFixes?.[neighbor]?.temp : null;
        if (Number.isFinite(neighborTemp)) {
            if (minutes >= boundary - SLOT_RAMP_MIN && minutes <= boundary + SLOT_RAMP_MIN) {
                const t = (minutes - (boundary - SLOT_RAMP_MIN)) / (2 * SLOT_RAMP_MIN);
                // `corrected` est du côté de `minutes` : avant la borne si le
                // créneau courant la précède, après sinon.
                const before = minutes < boundary;
                const left = before ? corrected : neighborTemp;
                const right = before ? neighborTemp : corrected;
                return left + (right - left) * t;
            }
            continue;
        }
        const dist = Math.abs(minutes - boundary);
        if (dist < SLOT_RAMP_MIN && Number.isFinite(measured)) {
            const w = dist / SLOT_RAMP_MIN;
            return w * corrected + (1 - w) * measured;
        }
    }
    return corrected;
}

// Temps retenu : le relevé, corrigé par l'utilisateur. Une correction vaut
// aussi sans relevé (service injoignable, date trop ancienne). Elle corrige
// le ciel et la température seulement : vent et cumul de pluie restent ceux
// du relevé — l'utilisateur décrit ce qu'il a vu, pas les mesures du modèle.
//
// Deux niveaux de correction, prioritaires CHAMP PAR CHAMP (le ciel et la
// température se décident indépendamment) : la correction d'étape
// (`stopFixes[stop.key]`), puis celle du moment (`fixes[date][slot]`), puis
// le relevé. La correction d'étape décrit ce qu'il a vu À cette étape
// pendant la visite : elle ne s'applique que si `minutes` est dans la
// fenêtre [arrivalMin, arrivalMin + visitMin] (bornes incluses). La fenêtre
// en minutes réelles fait qu'elle ne « fuit » pas : pendant le trajet qui
// suit, resolve est appelé avec une copie de l'étape mais des minutes
// postérieures au départ — hors fenêtre — et avant l'arrivée à l'étape
// suivante, des minutes antérieures. Sans options (appel à 4 arguments),
// le comportement est strictement celui des corrections de moment.
//
// Seule la température des corrections de MOMENT glisse en douceur aux
// bornes des créneaux (smoothedSlotTemp) : celle d'étape est courte et
// précise par nature — elle vaut à plat pendant la visite — et le ciel est
// catégoriel : ses sauts restent des sauts.
export function fixedWeather(raw, fixes, date, minutes, { stop = null, stopFixes = null } = {}) {
    const dayFixes = fixes?.[date];
    const slot = slotOf(minutes);
    const slotFix = dayFixes?.[slot];
    let stopFix = null;
    if (stop && stopFixes && typeof stop.key === 'string' && Number.isFinite(stop.arrivalMin)
        && minutes >= stop.arrivalMin && minutes <= stop.arrivalMin + (stop.visitMin ?? 0)) {
        const fix = stopFixes[stop.key];
        if (fix && typeof fix === 'object') stopFix = fix;
    }
    if (!slotFix && !stopFix) return raw;
    const night = raw ? raw.night : minutes < 6 * 60 || minutes >= 21 * 60;
    return {
        ...raw,
        sky: stopFix?.sky ?? slotFix?.sky ?? raw?.sky ?? null,
        temp: Number.isFinite(stopFix?.temp) ? stopFix.temp
            : (Number.isFinite(slotFix?.temp)
                ? smoothedSlotTemp(dayFixes, minutes, slot, slotFix.temp, raw?.temp)
                : (raw?.temp ?? null)),
        night,
    };
}

// Bornes d'une journée du parcours, en minutes : de l'arrivée à la première
// étape au départ de la dernière.
export function dayBounds(timeline, dayIndex) {
    const day = timeline?.days?.[dayIndex];
    const first = timeline?.stops?.[day?.first];
    const last = timeline?.stops?.[day?.last];
    if (!Number.isFinite(first?.arrivalMin) || !Number.isFinite(last?.arrivalMin)) return null;
    const to = last.arrivalMin + (last.visitMin ?? 0);
    return { from: first.arrivalMin, to: Math.max(first.arrivalMin, to) };
}

// Moments (matin, après-midi, soir) touchés par une journée.
export function daySlots(timeline, dayIndex) {
    const bounds = dayBounds(timeline, dayIndex);
    if (!bounds) return [];
    return WEATHER_SLOTS.slice(WEATHER_SLOTS.indexOf(slotOf(bounds.from)), WEATHER_SLOTS.indexOf(slotOf(bounds.to)) + 1);
}

function topOf(counts) {
    let best = null;
    for (const [key, n] of counts) if (best === null || n > counts.get(best)) best = key;
    return best;
}

// Résumé d'une journée sur les heures du parcours : { sky, min, max, wet,
// windMax, rainMm }. `sky` : le temps dominant ; `wet` : { sky, slot } quand
// il a plu ou neigé sans dominer (slot : le moment, null à plusieurs
// moments). `windMax` : plus forte vitesse relevée (km/h) ; `rainMm` : cumul
// des précipitations des heures touchées, dédupliqué — la journée est
// échantillonnée toutes les dix minutes, un même relevé horaire y revient
// donc plusieurs fois. `resolve(stop, date, minutes)` → temps retenu. null
// sans aucun relevé.
//
// Chaque minute de la grille est lue à la position du voyageur, comme la
// pastille : le plus petit quantum entier dont l'heure l'atteint est trouvé
// par dichotomie (les minutes sont monotones dans la journée), puis
// `trackWeatherAt` y fait la résolution positionnelle — la borne de fin reste
// à la dernière étape, la chronologie basculant déjà sur la nuit suivante.
// Sans champs quantiques exploitables — jeux de test minimalistes — repli sur
// l'ancienne lecture à l'étape atteinte.
export function daySummary(timeline, dayIndex, resolve) {
    const day = timeline?.days?.[dayIndex];
    const bounds = dayBounds(timeline, dayIndex);
    if (!bounds) return null;
    const dry = new Map();
    const wet = new Map();
    const wetSlots = new Set();
    const rainHours = new Set();
    let min = Infinity;
    let max = -Infinity;
    let windMax = null;
    let rainMm = 0;
    let rainKnown = false;
    let samples = 0;
    let wetCount = 0;
    let index = day.first;
    const first = timeline.stops[day.first];
    const lastStop = timeline.stops[day.last];
    const quantumBounds = Number.isFinite(first?.q) && Number.isFinite(lastStop?.departQ)
        ? [first.q, lastStop.departQ] : null;
    const steps = Math.max(1, Math.ceil((bounds.to - bounds.from) / 10));
    for (let k = 0; k <= steps; k++) {
        const minutes = bounds.from + ((bounds.to - bounds.from) * k) / steps;
        let w;
        let positional = false;
        if (quantumBounds) {
            const q = quantumAtMinutes(timeline, minutes, quantumBounds[0], quantumBounds[1], bounds.to);
            if (q !== null) {
                // À l'instant exact du départ de la dernière étape, la
                // chronologie bascule sur la nuit suivante ; la journée, elle,
                // finit encore à cette étape (fenêtre de visite inclusive).
                w = q >= lastStop.departQ
                    ? resolve(lastStop, day.date, minutes)
                    : trackWeatherAt(timeline, resolve, q);
                positional = true;
            }
        }
        if (!positional) {
            while (index < day.last && timeline.stops[index + 1].arrivalMin <= minutes) index++;
            w = resolve(timeline.stops[index], day.date, minutes);
        }
        if (!w) continue;
        if (Number.isFinite(w.temp)) {
            min = Math.min(min, w.temp);
            max = Math.max(max, w.temp);
        }
        if (Number.isFinite(w.windSpeed)) windMax = Math.max(windMax ?? -Infinity, w.windSpeed);
        if (Number.isFinite(w.precip)) {
            rainKnown = true;
            if (!rainHours.has(w.precipHour)) {
                rainHours.add(w.precipHour);
                rainMm += w.precip;
            }
        }
        if (!w.sky) continue;
        samples++;
        const isWet = WET_SKIES.includes(w.sky);
        const counts = isWet ? wet : dry;
        counts.set(w.sky, (counts.get(w.sky) || 0) + 1);
        if (isWet) {
            wetCount++;
            wetSlots.add(slotOf(minutes));
        }
    }
    if (!samples && min === Infinity) return null;
    const wetDominates = wetCount * 2 >= samples && wetCount > 0;
    return {
        sky: topOf(wetDominates ? wet : dry),
        min: min === Infinity ? null : Math.round(min) + 0,   // + 0 : jamais « -0 »
        max: max === -Infinity ? null : Math.round(max) + 0,
        wet: wetCount > 0 && !wetDominates
            ? { sky: topOf(wet), slot: wetSlots.size === 1 ? [...wetSlots][0] : null } : null,
        windMax,
        rainMm: rainKnown ? Math.round(rainMm * 10) / 10 + 0 : null,
    };
}

// Bilan météo du voyage (carton de fin) : agrégation des résumés de toutes
// les journées par familles de ciel (beau temps, grisaille, pluie, neige) —
// chaque journée avec ciel compte exactement une fois, sans dispersion entre
// bruine, pluie, forte pluie et orage. → { groups: [{ sky, count }] (tous
// les groupes non vides, triés par count décroissant — casse-égalité stable :
// première famille rencontrée d'abord), min, max } ou null sans aucune
// donnée. Les journées sans résumé (pas de relevé) ou sans ciel sont exclues
// des comptes ; `min`/`max` : min des mins et max des maxs des journées qui
// en ont (null quand aucune n'en a).
export function tripSummary(timeline, resolve) {
    const counts = new Map();
    let min = Infinity;
    let max = -Infinity;
    let days = 0;
    for (let index = 0; index < (timeline?.days?.length || 0); index++) {
        const summary = daySummary(timeline, index, resolve);
        if (!summary) continue;
        days++;
        const family = SKY_FAMILIES[summary.sky];
        if (family) counts.set(family, (counts.get(family) || 0) + 1);
        if (Number.isFinite(summary.min)) min = Math.min(min, summary.min);
        if (Number.isFinite(summary.max)) max = Math.max(max, summary.max);
    }
    if (!days) return null;
    // sort est stable : à compte égal, la famille de la première journée qui
    // la porte passe devant — déterministe.
    const groups = [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([sky, count]) => ({ sky, count }));
    return {
        groups,
        min: min === Infinity ? null : min,
        max: max === -Infinity ? null : max,
    };
}

// Heure murale (minutes depuis minuit, arrondie à la minute) d'un instant en
// secondes epoch, dans le fuseau du relevé — lever et coucher du soleil du
// carton de journée. Le nom du fuseau donne le vrai décalage à cette date
// (heure d'été comprise) ; `offset`, celui du jour de la demande, ne sert
// que de repli. null sans instant lisible ni fuseau exploitable.
export function wallMinutes(cell, seconds) {
    if (!Number.isFinite(seconds)) return null;
    const format = zoneFormat(cell?.timezone);
    if (format) {
        const p = Object.fromEntries(format.formatToParts(new Date(seconds * 1000)).map(({ type, value }) => [type, Number(value)]));
        return p.hour * 60 + p.minute + ((seconds % 60) >= 30 ? 1 : 0);
    }
    if (!Number.isFinite(cell?.offset)) return null;
    const shifted = Math.round((seconds + cell.offset) / 60) % (24 * 60);
    return shifted < 0 ? shifted + 24 * 60 : shifted;
}

// La journée a des étapes sans aucune heure sûre : elle démarre alors à
// l'heure par défaut et la météo est lue à des heures supposées. Les heures
// sûres sont celles qui ont confidence `anchored` (trace, photo, épingle,
// GPS ou Lab — parcours_reconstruct.mjs, importé ici sans cycle : il ne
// dépend pas de ce module).
export function dayTimeEstimated(timeline, dayIndex) {
    const day = timeline?.days?.[dayIndex];
    if (!day || !Number.isFinite(day.first) || !Number.isFinite(day.last) || day.last < day.first) return false;
    const stops = timeline.stops.slice(day.first, day.last + 1);
    return stops.length > 0 && !stops.some((stop) => stop.confidence === CONFIDENCE_ANCHORED);
}

// Espacement nominal des points de lecture de la météo le long d'un trajet
// (km) et plafond par trajet. Sans eux, le temps d'un trajet n'était lu
// qu'aux étapes — une averse traversée pendant trois heures de route
// n'apparaissait jamais.
export const LEG_SAMPLE_KM = 20;
export const LEG_SAMPLE_MAX = 8;

// Points de lecture de la météo le long des trajets : tableau aligné sur
// `timeline.legs` — pour chaque trajet concerné, [{ f, lat, lon, date }] à
// fractions de distance également réparties (f = i/(n+1)), null sinon.
// Exclus : les trajets de nuit (leur heure est celle du lendemain, lue à
// l'étape d'arrivée), les vols (la météo au sol le long de l'arc n'a pas de
// sens — on ne l'a pas vécue au sol), les trajets courts (n = 0) et ceux
// dont un bout n'a pas de coordonnées valides. Les positions suivent le
// chemin réel (itinéraire, trace) quand il existe — `pointOnLeg`. Mémoïsé
// par chronologie : les positions sont ainsi au bit près les mêmes entre
// la collecte (missingPoints de parcours_weather_ui.mjs) et la consommation
// (buildWeatherTrack) — leurs clés de relevé se rejoignent — et le calcul
// n'est pas refait à chaque demande.
const legSamplesMemo = new WeakMap();
export function legWeatherSamples(timeline) {
    const legs = timeline?.legs;
    if (!legs) return [];
    const memoed = legSamplesMemo.get(timeline);
    if (memoed) return memoed;
    const stops = timeline.stops || [];
    const memo = legs.map((leg, legIndex) => {
        if (leg.night || isFlight(leg) || !Number.isFinite(leg.km)) return null;
        const from = stops[leg.from];
        const to = stops[leg.to];
        if (!Number.isFinite(from?.lat) || !Number.isFinite(from?.lon)
            || !Number.isFinite(to?.lat) || !Number.isFinite(to?.lon)) return null;
        const date = timeline.days?.[to.day]?.date;
        if (!date) return null;
        const n = Math.min(LEG_SAMPLE_MAX, Math.floor(leg.km / LEG_SAMPLE_KM));
        if (n < 1) return null;
        const points = [];
        for (let i = 1; i <= n; i++) {
            const f = i / (n + 1);
            const [lon, lat] = pointOnLeg(timeline, legIndex, f);
            points.push({ f, lat, lon, date });
        }
        return points;
    });
    legSamplesMemo.set(timeline, memo);
    return memo;
}

// Points de passage météo de chaque trajet de jour : les échantillons du
// trajet entre les deux extrémités. Celles-ci sont des COPIES des étapes
// (pas les bouts du chemin) : leurs clés de relevé restent celles des étapes,
// et resolve y retrouve tout ce qu'une étape porte. Sans échantillon (trajet
// court, vol, nuit), les points de passage se réduisent aux deux étapes : le
// ciel bascule alors à mi-chemin et la température glisse de l'une à l'autre,
// comme avant l'échantillonnage. Mémoïsé par chronologie : les copies sont
// stables et servent à la piste comme aux résumés.
const legWaypointsMemo = new WeakMap();
export function legWaypoints(timeline) {
    const legs = timeline?.legs;
    if (!legs) return [];
    const memoed = legWaypointsMemo.get(timeline);
    if (memoed) return memoed;
    const stops = timeline.stops || [];
    const samples = legWeatherSamples(timeline);
    const memo = legs.map((leg, i) => {
        if (leg.night) return null;
        const from = stops[leg.from];
        const to = stops[leg.to];
        if (!from || !to) return null;
        return [
            { ...from, f: 0 },
            ...(samples[i] || []),
            { ...to, f: 1 },
        ];
    });
    legWaypointsMemo.set(timeline, memo);
    return memo;
}

// Temps résolu à un quantum, exactement comme la piste le lit : en trajet de
// jour, ciel du point de passage le plus proche et température glissée de
// l'un au suivant ; hors trajet, à l'étape atteinte (ou d'arrivée pour un
// trajet de nuit). `resolve(stop, date, minutes)` → temps retenu.
export function trackWeatherAt(timeline, resolve, q) {
    const stops = timeline?.stops || [];
    const state = stateAt(timeline, q);
    const head = headAt(timeline, q);
    if (!state || !head) return null;
    const leg = head.leg >= 0 ? timeline.legs[head.leg] : null;
    const at = (stop) => (stop ? resolve(stop, state.date, state.minutes) : null);
    if (leg && !leg.night) {
        // En chemin : le ciel est celui du point de passage le plus proche,
        // la température glisse de l'un au suivant.
        const waypoints = legWaypoints(timeline)[head.leg];
        if (!waypoints) return null;
        let i = 0;
        while (i + 1 < waypoints.length && waypoints[i + 1].f < head.progress) i++;
        if (i + 1 >= waypoints.length) i = waypoints.length - 2;
        const wa = waypoints[i];
        const wb = waypoints[i + 1];
        const span = wb.f - wa.f;
        const rel = span > 0 ? Math.min(1, Math.max(0, (head.progress - wa.f) / span)) : 0;
        const a = at(wa);
        const b = at(wb);
        let w = (rel < 0.5 ? a : b) || a || b;
        if (Number.isFinite(a?.temp) && Number.isFinite(b?.temp)) {
            w = { ...w, temp: a.temp + (b.temp - a.temp) * rel };
        }
        return w;
    }
    return at(stops[leg ? leg.to : Math.max(0, state.reached)]);
}

// Plus petit quantum entier de [fromQ, toQ] dont l'heure atteint `minutes`,
// par dichotomie — les minutes sont monotones non décroissantes dans une
// journée. `endMinutes` est l'heure exacte de la borne de fin : à l'instant du
// départ, `stateAt` bascule déjà sur le trajet (la nuit, entre deux journées),
// alors que la journée y finit encore. null si les bornes ne sont pas
// exploitables ou si la chronologie ne donne pas d'heure finie (repli de
// daySummary).
function quantumAtMinutes(timeline, minutes, fromQ, toQ, endMinutes = null) {
    if (!Number.isFinite(fromQ) || !Number.isFinite(toQ)) return null;
    let lo = Math.ceil(Math.min(fromQ, toQ));
    let hi = Math.floor(Math.max(fromQ, toQ));
    if (hi < lo) return null;
    const minutesAt = (q) => (q >= toQ && Number.isFinite(endMinutes)
        ? endMinutes
        : (stateAt(timeline, q)?.minutes ?? -Infinity));
    while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (minutesAt(mid) >= minutes) hi = mid;
        else lo = mid + 1;
    }
    return Number.isFinite(minutesAt(lo)) ? lo : null;
}

// Piste de la météo : { temps (par quantum, null sans relevé), sun (hauteur
// du soleil par quantum : { altitude, east }, null sans relevé), runs :
// [{ fromQ, sky, night, wind }] }. Un temps qui dure moins de `minQ` quanta à
// l'écran est absorbé par le précédent : l'icône ne clignote pas quand la
// lecture traverse trois heures en une seconde.
export function buildWeatherTrack(timeline, resolve, minQ = 10) {
    const quanta = Math.ceil(timeline?.quanta || 0);
    const stops = timeline?.stops || [];
    const temps = new Array(quanta + 1).fill(null);
    const runs = [];
    const sun = new Array(quanta + 1).fill(null);
    const winds = new Array(quanta + 1).fill(null);
    if (!stops.length) return { temps, sun, runs };
    // La résolution positionnelle est partagée avec les résumés ; ses points
    // de passage sont mémoïsés une fois par chronologie dans legWaypoints.
    const sunOf = (w, stop) => {
        if (!w || !stop || !Number.isFinite(w.utc)) return null;
        const { altitude, azimuth } = sunPosition(w.utc, stop.lat, stop.lon);
        return { altitude, east: azimuth < 180 };
    };
    for (let q = 0; q <= quanta; q++) {
        const head = headAt(timeline, q);
        const leg = head?.leg >= 0 ? timeline.legs[head.leg] : null;
        const w = trackWeatherAt(timeline, resolve, q);
        temps[q] = Number.isFinite(w?.temp) ? w.temp : null;
        winds[q] = Number.isFinite(w?.wind) ? w.wind : null;
        if (leg?.night) {
            // D'une journée à l'autre, l'heure saute du soir au matin : le
            // soleil, lui, glisse — l'aube se lève en fin de nuit.
            const from = sun[Math.max(0, Math.ceil(leg.startQ) - 1)];
            const to = sunOf(w, stops[leg.to]);
            sun[q] = from && to
                ? { altitude: from.altitude + (to.altitude - from.altitude) * head.progress, east: head.progress > 0.5 ? to.east : from.east }
                : to || from;
        } else {
            // Le soleil se calcule à la position exacte de la tête : sur un
            // long trajet est-ouest, il suit le voyageur (à une étape, la
            // tête est l'étape — même résultat qu'avant).
            sun[q] = sunOf(w, head) || sun[q - 1] || null;
        }
        const sky = w?.sky ?? null;
        // Jour et nuit ne se distinguent que par le soleil ou la lune.
        const night = !!w?.night && (sky === 'clear' || sky === 'partly');
        const last = runs[runs.length - 1];
        if (!last || last.sky !== sky || last.night !== night) runs.push({ fromQ: q, sky, night });
    }
    // Absorption des passages trop brefs ; le tout premier cède au suivant.
    const kept = [];
    runs.forEach((run, i) => {
        const toQ = runs[i + 1]?.fromQ ?? quanta + 1;
        const last = kept[kept.length - 1];
        if (last && last.sky === run.sky && last.night === run.night) return;
        if (toQ - run.fromQ < minQ && runs.length > 1 && (last || i < runs.length - 1)) {
            if (!last && runs[i + 1]) runs[i + 1] = { ...runs[i + 1], fromQ: run.fromQ };
            return;
        }
        kept.push(run);
    });
    // Un vent par passage : la pluie garde son inclinaison tant qu'elle dure.
    kept.forEach((run, i) => {
        const span = winds.slice(run.fromQ, kept[i + 1]?.fromQ ?? quanta + 1).filter((wind) => wind !== null);
        run.wind = span.length ? span.reduce((sum, wind) => sum + wind, 0) / span.length : 0;
    });
    return { temps, sun, runs: kept };
}

// Temps à l'arrivée de chaque étape : Map clé → { sky, temp, night }, sans
// celles qui n'ont pas de relevé — fiche des caches.
export function stopWeathers(timeline, resolve) {
    const out = new Map();
    for (const stop of timeline?.stops || []) {
        if (!Number.isFinite(stop.arrivalMin)) continue;
        const w = resolve(stop, timeline.days[stop.day]?.date, stop.arrivalMin);
        if (!w || (!w.sky && !Number.isFinite(w.temp))) continue;
        out.set(stop.key, { sky: w.sky, temp: Number.isFinite(w.temp) ? Math.round(w.temp) + 0 : null, night: !!w.night });
    }
    return out;
}

// Découpage du trait « selon la température » : segments réguliers d'environ
// cinq kilomètres, plafonnés pour qu'un très long trajet reste borné. Le
// découpage est volontairement indépendant des échantillons de relevé : la
// piste interpole déjà leurs valeurs, n'importe quelle fraction peut donc y
// être lue.
export const TRAIL_TEMPERATURE_SEGMENT_KM = 5;
export const TRAIL_TEMPERATURE_SEGMENT_MAX = 24;

export function temperatureTrailSegmentCount(km) {
    if (!Number.isFinite(km) || km <= 0) return 1;
    return Math.max(1, Math.min(TRAIL_TEMPERATURE_SEGMENT_MAX, Math.ceil(km / TRAIL_TEMPERATURE_SEGMENT_KM)));
}

// Tonalités des segments d'un trajet : température de la piste au quantum où
// la tête en atteint le milieu, arrondie au degré ; null par segment sans
// donnée. `tempAt(q)` est le même accès que la pastille (corrections déjà
// appliquées). La nuit n'a pas de température de trajet : null, comme pour
// `legTemperatures` — l'appelant garde alors son trait indécoupé.
export function temperatureTrailSegmentTones(leg, tempAt) {
    if (!leg || leg.night) return null;
    const count = temperatureTrailSegmentCount(leg.km);
    const tones = [];
    for (let i = 0; i < count; i++) {
        const q = legQuantumAtProgress(leg, (i + 0.5) / count);
        const temp = typeof tempAt === 'function' ? tempAt(q) : null;
        tones.push(Number.isFinite(temp) ? Math.round(temp) + 0 : null);
    }
    return tones;
}

// Température d'un trajet (degré entier, moyenne du départ et de l'arrivée)
// par rang de trajet ; null la nuit et sans relevé — couleur du trait.
export function legTemperatures(timeline, resolve) {
    const stops = timeline?.stops || [];
    return (timeline?.legs || []).map((leg) => {
        if (leg.night) return null;
        const at = (stop, minutes) => (Number.isFinite(minutes)
            ? resolve(stop, timeline.days[stop.day]?.date, minutes)?.temp : null);
        const from = stops[leg.from];
        const to = stops[leg.to];
        const known = [at(from, from.arrivalMin + (from.visitMin ?? 0)), at(to, to.arrivalMin)].filter(Number.isFinite);
        return known.length ? Math.round(known.reduce((sum, v) => sum + v, 0) / known.length) + 0 : null;
    });
}

// Courbe des températures (panneau Stats) : une valeur par quantum, coupée la
// nuit entre deux journées — l'heure y saute du soir au matin. Même forme que
// le profil d'altitude : { points: [{ d (quantum), e (°C ou null) }], min,
// max } ; min et max null sans aucun relevé.
export function temperatureCurve(timeline, track) {
    const points = (track?.temps || []).map((temp, q) => ({ d: q, e: temp }));
    for (const leg of timeline?.legs || []) {
        if (!leg.night) continue;
        for (let q = Math.ceil(leg.startQ); q < leg.endQ && q < points.length; q++) points[q].e = null;
    }
    let min = Infinity;
    let max = -Infinity;
    for (const { e } of points) {
        if (e === null) continue;
        min = Math.min(min, e);
        max = Math.max(max, e);
    }
    return {
        points,
        min: min === Infinity ? null : min,
        max: max === -Infinity ? null : max,
    };
}

// Position sur la courbe à `q` (Infinity : la fin) : `e` null la nuit, `curve`
// la dernière température connue.
export function temperatureAt(curve, q) {
    const points = curve?.points || [];
    if (!points.length) return null;
    const i = Math.max(0, Math.min(points.length - 1, Math.floor(q)));
    let k = i;
    while (k > 0 && points[k].e === null) k--;
    return { d: points[i].d, e: points[i].e, curve: points[k].e };
}

// Ouverture du parapluie du géocacheur à `qf`, de 0 à 1 : il pleut (ou neige)
// et il est dehors — à une étape, à pied, à vélo ; pas en voiture, ni la nuit
// entre deux journées. Il s'ouvre et se ferme en `fadeQ` quanta.
export function umbrellaAt(track, timeline, qf, fadeQ = 4) {
    const wet = ambienceAt(track, qf, fadeQ)
        .reduce((sum, { sky, weight }) => sum + (WET_SKIES.includes(sky) ? weight : 0), 0);
    if (!(wet > 0) || !timeline) return 0;
    const ramp = (from) => (fadeQ > 0 ? Math.min(1, Math.max(0, (qf - from) / fadeQ)) : 1);
    const outside = (index) => ['walk', 'bike'].includes(legTravelMode(timeline, index));
    const current = legIndexAt(timeline, qf);
    let out = 1;
    if (current >= 0) out = outside(current) ? 1 : 1 - ramp(timeline.legs[current].startQ);
    else {
        const reached = reachedIndex(timeline, qf);
        if (reached > 0 && timeline.legs[reached - 1]?.to === reached && !outside(reached - 1)) out = ramp(timeline.stops[reached].q);
    }
    return Math.min(1, wet) * out;
}

// Pastille à `qf` : { sky, night, temp, mix, from } — `from` : le temps
// précédent, encore visible tant que `mix` (0 à 1, sur `fadeQ` quanta) n'est
// pas arrivé à 1. null sans ciel ni température.
export function badgeAt(track, qf, fadeQ = 3) {
    if (!track?.runs?.length) return null;
    let i = 0;
    while (i + 1 < track.runs.length && track.runs[i + 1].fromQ <= qf) i++;
    const run = track.runs[i];
    const q = Math.min(track.temps.length - 1, Math.max(0, Math.floor(qf)));
    const temp = track.temps[q];
    if (run.sky === null && temp === null) return null;
    const mix = i === 0 || fadeQ <= 0 ? 1 : Math.min(1, Math.max(0, (qf - run.fromQ) / fadeQ));
    return {
        sky: run.sky,
        night: run.night,
        temp: temp === null ? null : Math.round(temp) + 0,
        mix,
        from: mix < 1 ? { sky: track.runs[i - 1].sky, night: track.runs[i - 1].night } : null,
    };
}
