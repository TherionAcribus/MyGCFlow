// Météo d'un parcours (static/js/parcours_weather.mjs) : lecture du relevé,
// corrections, résumé d'une journée et piste de la pastille.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    badgeAt, buildWeatherTrack, daySlots, daySummary, dayTimeEstimated, fixedWeather, legTemperatures, localMinutes,
    normalizeWeatherSettings, SKIES, slotOf, stopWeathers, temperatureAt, temperatureCurve, umbrellaAt,
    weatherAt, wetSky, withFix, zoneOffsetMinutes,
} from '../../static/js/parcours_weather.mjs';
import { drawSky, temperatureText } from '../../static/js/parcours_sky_draw.mjs';
import {
    badgeLayout, drawTemperatureLegend, drawUmbrella, drawWeatherBadge, temperatureLegendLayout,
} from '../../static/js/parcours_weather_draw.mjs';
import { TEMPERATURE_SCALE } from '../../static/js/parcours_style.mjs';
import { buildParcoursTimeline } from '../../static/js/parcours_timeline.mjs';

const DATE = '2024-08-14';
// Réponse réelle du service en décembre : la journée d'août commence à 23:00
// UTC, soit 01:00 heure d'été.
const START = Date.UTC(2024, 7, 13, 23) / 1000;

function cell(overrides = {}) {
    const n = 24;
    const fill = (value) => new Array(n).fill(value);
    return {
        timezone: 'Europe/Paris', offset: 3600, elevation: 500,
        time: Array.from({ length: n }, (_, h) => START + h * 3600),
        temp: Array.from({ length: n }, (_, h) => h),
        code: fill(0), precip: fill(0), snow: fill(0), cloud: fill(0),
        wind: fill(0), windDir: fill(0), isDay: fill(1),
        sunrise: Date.UTC(2024, 7, 14, 4, 30) / 1000,
        sunset: Date.UTC(2024, 7, 14, 18, 50) / 1000,
        ...overrides,
    };
}

function set(values, changes) {
    return values.map((value, i) => changes[i] ?? value);
}

test('heures locales : vrai décalage de la date, pas celui de la demande', () => {
    const minutes = localMinutes(cell(), DATE);
    assert.equal(minutes[0], 60);
    assert.equal(minutes[23], 24 * 60);
    // Fuseau inconnu du navigateur : décalage donné par le service.
    assert.equal(localMinutes(cell({ timezone: 'Lune/Mer' }), DATE)[0], 0);
});

test('décalage du fuseau à la date : heure d’été et d’hiver, fuseaux fixes, inconnu', () => {
    assert.equal(zoneOffsetMinutes('Europe/Paris', '2024-01-15'), 60);
    assert.equal(zoneOffsetMinutes('Europe/Paris', '2024-08-14'), 120);
    assert.equal(zoneOffsetMinutes('Australia/Brisbane', '2024-01-15'), 600);
    assert.equal(zoneOffsetMinutes('Australia/Brisbane', '2024-08-14'), 600);
    // Fuseaux à la demi-heure et à l'ouest d'UTC.
    assert.equal(zoneOffsetMinutes('Australia/Adelaide', '2024-01-15'), 630);
    assert.equal(zoneOffsetMinutes('America/New_York', '2024-01-15'), -300);
    // Fuseau vide, inconnu ou date illisible : pas de comparaison possible.
    assert.equal(zoneOffsetMinutes('Lune/Mer', '2024-08-14'), null);
    assert.equal(zoneOffsetMinutes('', '2024-08-14'), null);
    assert.equal(zoneOffsetMinutes(null, '2024-08-14'), null);
    assert.equal(zoneOffsetMinutes('Europe/Paris', 'nope'), null);
});

test('température interpolée et ramenée à l’altitude de l’étape', () => {
    // 10:00 → échantillon 9 (9°), 11:00 → 10°.
    assert.equal(weatherAt(cell(), DATE, 630).temp, 9.5);
    assert.ok(Math.abs(weatherAt(cell(), DATE, 630, 1500).temp - 3) < 1e-9);
    // Relief inconnu : la température de la case.
    assert.equal(weatherAt(cell({ elevation: null }), DATE, 630, 1500).temp, 9.5);
    // Trop loin de tout relevé, ou relevé vide.
    assert.equal(weatherAt(cell(), DATE, 30 * 60), null);
    assert.equal(weatherAt(null, DATE, 600), null);
});

test('la pluie d’un relevé couvre l’heure qui le précède', () => {
    const base = cell();
    // Pluie relevée à 15:00 (échantillon 14).
    const wet = cell({ code: set(base.code, { 14: 61 }), precip: set(base.precip, { 14: 2 }) });
    assert.equal(weatherAt(wet, DATE, 13 * 60 + 50).sky, 'clear');
    assert.equal(weatherAt(wet, DATE, 14 * 60 + 5).sky, 'rain');
    assert.equal(weatherAt(wet, DATE, 15 * 60).sky, 'rain');
    assert.equal(weatherAt(wet, DATE, 15 * 60 + 1).sky, 'clear');
});

test('vent et pluie du relevé : vitesse vraie, cumul et heure de déduplication', () => {
    const base = cell();
    const wet = cell({
        code: set(base.code, { 14: 61 }),
        precip: set(base.precip, { 14: 2.4 }),
        wind: new Array(24).fill(32),
        windDir: new Array(24).fill(270),
    });
    const w = weatherAt(wet, DATE, 14 * 60 + 5);
    assert.equal(w.windSpeed, 32);
    // Le vent vient de l'ouest : il pousse la pluie vers l'est (signe positif).
    assert.equal(w.wind, 32);
    assert.equal(w.precip, 2.4);
    assert.equal(w.precipHour, wet.time[14]);
    const missing = weatherAt(cell({ wind: new Array(24).fill(NaN), precip: new Array(24).fill(NaN) }), DATE, 600);
    assert.equal(missing.windSpeed, null);
    assert.equal(missing.precip, null);
    // Une correction change ciel et température, pas les mesures du relevé.
    const fixed = fixedWeather(w, { [DATE]: { afternoon: { sky: 'snow', temp: -2 } } }, DATE, 14 * 60 + 5);
    assert.equal(fixed.sky, 'snow');
    assert.equal(fixed.windSpeed, 32);
    assert.equal(fixed.precip, 2.4);
});

test('codes : bruine imperceptible ignorée, intensités', () => {
    assert.equal(wetSky(51, 0.1, 0), null);
    assert.equal(wetSky(53, 0.7, 0), 'drizzle');
    assert.equal(wetSky(61, 1.6, 0), 'rain');
    assert.equal(wetSky(80, 6, 0), 'heavy_rain');
    assert.equal(wetSky(73, 0, 0.7), 'snow');
    assert.equal(wetSky(95, 0, 0), 'thunder');
    assert.equal(wetSky(3, 5, 0), null);
    const sky = (extra) => weatherAt(cell(extra), DATE, 600).sky;
    assert.equal(sky({ cloud: new Array(24).fill(50) }), 'partly');
    assert.equal(sky({ cloud: new Array(24).fill(95) }), 'overcast');
    assert.equal(sky({ code: new Array(24).fill(45) }), 'fog');
});

test('nuit : lever et coucher du soleil, sinon is_day', () => {
    assert.equal(weatherAt(cell(), DATE, 6 * 60).night, true);         // lever à 6:30
    assert.equal(weatherAt(cell(), DATE, 12 * 60).night, false);
    assert.equal(weatherAt(cell(), DATE, 21 * 60).night, true);        // coucher à 20:50
    assert.equal(weatherAt(cell({ sunrise: null, isDay: new Array(24).fill(0) }), DATE, 720).night, true);
});

test('corrections : par moment, avec ou sans relevé', () => {
    assert.deepEqual([0, 719, 720, 1079, 1080].map(slotOf), ['morning', 'morning', 'afternoon', 'afternoon', 'evening']);
    let fixes = withFix({}, DATE, 'morning', { sky: 'rain' });
    fixes = withFix(fixes, DATE, 'morning', { temp: 8 });
    assert.deepEqual(fixes, { [DATE]: { morning: { sky: 'rain', temp: 8 } } });
    const raw = { sky: 'clear', temp: 20, night: false };
    assert.deepEqual(fixedWeather(raw, fixes, DATE, 600), { sky: 'rain', temp: 8, night: false });
    assert.equal(fixedWeather(raw, fixes, DATE, 800), raw);
    assert.deepEqual(fixedWeather(null, fixes, DATE, 600), { sky: 'rain', temp: 8, night: false });
    // Tout effacer ne laisse ni moment ni journée vide.
    assert.deepEqual(withFix(fixes, DATE, 'morning', { sky: null, temp: null }), {});
    assert.deepEqual(normalizeWeatherSettings({ enabled: 'oui', badge: 'milieu', fixes: [] }),
        { enabled: false, badge: 'top_left', ambience: 'normal', light: true, umbrella: true, fixes: {} });
});

// Deux journées de trois étapes, de 9:00 à 17:00.
function timelineOf() {
    const stop = (key, minutes, lon) => ({
        key, kind: 'find', lat: 45, lon, arrivalMin: minutes, visitMin: 10, confidence: 'anchored',
    });
    const day = (date, d) => ({
        date, excluded: [],
        stops: [stop(`A${d}`, 540, 6 + d), stop(`B${d}`, 780, 6.05 + d), stop(`C${d}`, 1010, 6.1 + d)],
    });
    return buildParcoursTimeline({ days: [day('2024-08-14', 0), day('2024-08-15', 1)] }, {});
}

test('résumé : heures du parcours seulement, averse citée avec son moment', () => {
    const timeline = timelineOf();
    assert.equal(timeline.days.length, 2);
    assert.deepEqual(daySlots(timeline, 0), ['morning', 'afternoon']);
    // Une averse à 3 h du matin n'y est pas ; celle de 16 h, si.
    const base = cell();
    const rainy = cell({ code: set(base.code, { 3: 61, 15: 61 }), precip: set(base.precip, { 3: 3, 15: 3 }) });
    const resolve = (_stop, date, minutes) => (date === DATE ? weatherAt(rainy, date, minutes) : null);
    assert.deepEqual(daySummary(timeline, 0, resolve),
        { sky: 'clear', min: 8, max: 16, wet: { sky: 'rain', slot: 'afternoon' }, windMax: 0, rainMm: 3 });
    assert.equal(daySummary(timeline, 1, resolve), null);
    // Pluie dominante : c'est le temps de la journée, plus une mention.
    assert.deepEqual(daySummary(timeline, 0, () => ({ sky: 'rain', temp: -0.2, night: false })),
        { sky: 'rain', min: 0, max: 0, wet: null, windMax: null, rainMm: null });
    // À plusieurs moments : sans moment.
    const twice = (_s, _d, m) => ({ sky: (m > 700 && m < 740) ? 'snow' : 'overcast', temp: null });
    assert.deepEqual(daySummary(timeline, 0, twice), {
        sky: 'overcast', min: null, max: null, wet: { sky: 'snow', slot: null }, windMax: null, rainMm: null,
    });
});

test('résumé : vent maximal et cumul de pluie dédupliqué par relevé horaire', () => {
    const timeline = timelineOf();
    // 0,26 mm sur 10:00 et 11:00 : chaque heure est échantillonnée six fois,
    // mais ne doit compter qu'une fois (0,52 → 0,5 arrondi au dixième).
    const resolve = (_stop, _date, minutes) => {
        const hour = Math.floor(minutes / 60);
        return {
            sky: 'clear', temp: null, night: false,
            windSpeed: minutes / 60,
            precip: hour === 10 || hour === 11 ? 0.26 : 0,
            precipHour: hour * 3600,
        };
    };
    const summary = daySummary(timeline, 0, resolve);
    assert.equal(summary.windMax, 17);
    assert.equal(summary.rainMm, 0.5);
    // Zéro fini : la journée est connue sèche, ce n'est pas une absence de donnée.
    const dry = daySummary(timeline, 0, () => ({ sky: 'clear', temp: null, precip: 0, precipHour: 1 }));
    assert.equal(dry.rainMm, 0);
});

test('heures estimées : vrai tant qu’aucune étape de la journée n’est ancrée', () => {
    const timeline = {
        days: [{ first: 0, last: 1 }, { first: 2, last: 2 }],
        stops: [{ confidence: 'logged' }, { confidence: 'geo' }, { confidence: 'anchored' }],
    };
    assert.equal(dayTimeEstimated(timeline, 0), true);
    assert.equal(dayTimeEstimated(timeline, 1), false);
    assert.equal(dayTimeEstimated({ days: [], stops: [] }, 0), false);
});

test('pastille : temps trop brefs absorbés, fondu, sans relevé rien', () => {
    const timeline = timelineOf();
    const resolve = (stop) => ({ sky: stop.key.startsWith('B') ? 'rain' : 'clear', temp: 10, night: false });
    const track = buildWeatherTrack(timeline, resolve, 5);
    assert.equal(track.runs[0].fromQ, 0);
    assert.deepEqual(track.runs.map((run) => run.sky), ['clear', 'rain', 'clear', 'rain', 'clear']);
    for (let i = 1; i < track.runs.length; i++) assert.ok(track.runs[i].fromQ - track.runs[i - 1].fromQ >= 5);
    // Tout est plus bref que le minimum : un seul temps, jamais de clignotement.
    assert.equal(buildWeatherTrack(timeline, resolve, 10_000).runs.length, 1);
    const at = track.runs[1].fromQ;
    assert.deepEqual(badgeAt(track, at + 1, 4), { sky: 'rain', night: false, temp: 10, mix: 0.25, from: { sky: 'clear', night: false } });
    assert.equal(badgeAt(track, at + 4, 4).from, null);
    assert.equal(badgeAt(track, at, 0).mix, 1);
    assert.equal(badgeAt(buildWeatherTrack(timeline, () => null), 3), null);
    assert.equal(badgeAt(null, 3), null);
});

test('étapes, trajets et courbe : températures à l’heure du passage', () => {
    const timeline = timelineOf();
    // 1° par heure : 9° à l'arrivée à 9:00.
    const resolve = (_s, date, minutes) => (date === DATE ? { sky: 'clear', temp: minutes / 60, night: false, utc: 5 } : null);
    const stops = stopWeathers(timeline, resolve);
    assert.deepEqual([...stops], [
        ['A0', { sky: 'clear', temp: 9, night: false }],
        ['B0', { sky: 'clear', temp: 13, night: false }],
        ['C0', { sky: 'clear', temp: 17, night: false }],
    ]);
    // Trajets : moyenne du départ et de l'arrivée ; nuit et sans relevé, rien.
    assert.deepEqual(legTemperatures(timeline, resolve), [11, 15, null, null, null]);
    assert.deepEqual(legTemperatures(timeline, () => ({ sky: 'snow', temp: -0.2 })).slice(0, 3), [0, 0, null]);
    assert.ok(Object.is(legTemperatures(timeline, () => ({ temp: -0.2 }))[0], 0));

    const curve = temperatureCurve(timeline, buildWeatherTrack(timeline, resolve, 5));
    assert.ok(Math.abs(curve.min - 9) < 0.01, String(curve.min));
    assert.ok(curve.max > 16.8 && curve.max < 17.5, String(curve.max));
    const night = timeline.legs.find((leg) => leg.night);
    const asleep = temperatureAt(curve, night.startQ + 2);
    assert.equal(asleep.e, null);
    assert.ok(asleep.curve > 16, 'la tête attend à la dernière température connue');
    assert.equal(temperatureAt(curve, Infinity).d, curve.points.length - 1);
    const none = temperatureCurve(timeline, buildWeatherTrack(timeline, () => null, 5));
    assert.deepEqual([none.min, none.max], [null, null]);
    assert.equal(temperatureAt(none, 10).curve, null);
    assert.equal(temperatureAt(null, 10), null);
});

test('parapluie : sous la pluie, dehors ; fermé en voiture et la nuit', () => {
    const timeline = timelineOf();
    const rain = buildWeatherTrack(timeline, () => ({ sky: 'rain', temp: 10, night: false }), 5);
    const dry = buildWeatherTrack(timeline, () => ({ sky: 'overcast', temp: 10, night: false }), 5);
    const stop = timeline.stops[1];
    const middle = (stop.q + stop.departQ) / 2;
    assert.equal(umbrellaAt(rain, timeline, stop.departQ - 0.01, 1), 1);
    assert.equal(umbrellaAt(dry, timeline, middle, 1), 0);
    const [leg] = timeline.legs;
    const during = (leg.startQ + leg.endQ) / 2;
    const byMode = (forced) => ({ ...timeline, legs: timeline.legs.map((l, i) => (i === 0 ? { ...l, forced } : l)) });
    assert.equal(umbrellaAt(rain, byMode('walk'), during, 1), 1);
    assert.equal(umbrellaAt(rain, byMode('car'), during, 1), 0);
    // Il se referme en montant en voiture, se rouvre en descendant.
    assert.equal(umbrellaAt(rain, byMode('car'), leg.startQ + 1, 4), 0.75);
    assert.equal(umbrellaAt(rain, byMode('car'), stop.q + 1, 4), 0.25);
    const night = timeline.legs.find((l) => l.night);
    assert.equal(umbrellaAt(rain, timeline, (night.startQ + night.endQ) / 2, 1), 0);
    assert.equal(umbrellaAt(null, timeline, 3), 0);
});

test('légende des températures : échelle fixe, bornes, curseur écrêté', () => {
    const arcs = [];
    const texts = [];
    const stops = [];
    const alphaStack = [];
    const ctx = {
        globalAlpha: 1,
        measureText: (text) => ({ width: text.length * 6 }),
        createLinearGradient: () => ({ addColorStop: (at, color) => stops.push([at, color]) }),
        save() { alphaStack.push(this.globalAlpha); },
        restore() { const alpha = alphaStack.pop(); if (alpha !== undefined) this.globalAlpha = alpha; },
        beginPath() {}, rect() {}, roundRect() {}, fill() {}, stroke() {},
        arc: (x, y, radius) => arcs.push([x, y, radius]),
        fillText: (text, x, y) => texts.push([text, x, y, ctx.textAlign]),
    };
    const look = { font: 'sans', textColor: '#212529', backgroundColor: '#ffffff', backgroundOpacity: 90, accent: '#0072c6' };
    const layout = temperatureLegendLayout(ctx, look, { ratio: 1, title: 'Température', temp: 24 });
    assert.equal(layout.title, 'Température');
    assert.equal(layout.tempText, '24°');
    assert.equal(layout.lowText, '−10°');
    assert.equal(layout.highText, '35°');
    assert.equal(layout.w, 140);
    assert.equal(layout.h, 44);
    assert.ok(layout.bar.w >= 120);
    // La valeur réserve toujours la largeur de « −88° » : la carte ne respire
    // ni quand le degré change, ni quand le relevé manque.
    const widths = [null, 0, 9, 24, -12].map((temp) => temperatureLegendLayout(ctx, look, { ratio: 1, title: 'Température', temp }).w);
    assert.deepEqual(widths, new Array(widths.length).fill(layout.w));
    const longTitle = 'Température vraiment longue';
    const longWidths = [null, 24, -12].map((temp) => temperatureLegendLayout(ctx, look, { ratio: 1, title: longTitle, temp }).w);
    assert.deepEqual(longWidths, new Array(longWidths.length).fill(longWidths[0]));
    assert.ok(longWidths[0] > layout.w);
    assert.equal(temperatureLegendLayout(ctx, look, { ratio: 1, title: 'Température', temp: -12 }).tempText, '−12°');
    assert.equal(temperatureLegendLayout(ctx, look, { ratio: 1, title: 'Température', temp: null }).tempText, '');
    assert.equal(layout.titleX, layout.bar.x);
    assert.equal(layout.tempX, layout.bar.x + layout.bar.w);

    drawTemperatureLegend(ctx, layout, look, 20, 30, { temp: 24, alpha: 0.5 });
    assert.equal(ctx.globalAlpha, 1);
    assert.equal(stops.length, TEMPERATURE_SCALE.length);
    assert.deepEqual(stops[0], [0, TEMPERATURE_SCALE[0][1]]);
    assert.deepEqual(stops.at(-1), [1, TEMPERATURE_SCALE.at(-1)[1]]);
    assert.ok(texts.some(([text]) => text === 'Température'));
    assert.ok(texts.some(([text]) => text === '−10°'));
    assert.ok(texts.some(([text]) => text === '35°'));
    // Ligne de titre : titre à gauche, valeur alignée à droite, positions
    // indépendantes de la présence de la valeur.
    const titleEntry = texts.find(([text]) => text === 'Température');
    assert.deepEqual(titleEntry, ['Température', 20 + layout.titleX, 30 + layout.titleY, 'left']);
    const valueEntry = texts.find(([text]) => text === '24°');
    assert.deepEqual(valueEntry, ['24°', 20 + layout.tempX, 30 + layout.titleY, 'right']);
    const expected = 20 + layout.bar.x + layout.bar.w * ((24 - layout.low) / (layout.high - layout.low));
    assert.ok(Math.abs(arcs[0][0] - expected) < 1e-9, `${arcs[0][0]} != ${expected}`);
    // Sans relevé : carte et barre, pas de curseur ni de valeur sur la ligne
    // de titre. Hors échelle : écrêté aux bornes, exactement comme
    // temperatureColor.
    const valuesOnTitleLine = () => texts.filter(([text, x, y]) => (
        y === 30 + layout.titleY && x === 20 + layout.tempX && text.endsWith('°')
    )).length;
    assert.equal(valuesOnTitleLine(), 1);
    arcs.length = 0;
    drawTemperatureLegend(ctx, layout, look, 20, 30, { temp: null });
    assert.equal(arcs.length, 0);
    assert.equal(valuesOnTitleLine(), 1);
    drawTemperatureLegend(ctx, layout, look, 20, 30, { temp: -30 });
    drawTemperatureLegend(ctx, layout, look, 20, 30, { temp: 50 });
    assert.equal(arcs[0][0], 20 + layout.bar.x);
    assert.equal(arcs[1][0], 20 + layout.bar.x + layout.bar.w);
});

test('dessin : chaque temps a une icône, la pastille garde sa largeur', () => {
    let painted = 0;
    const ctx = new Proxy({ globalAlpha: 1, measureText: (text) => ({ width: text.length * 10 }) }, {
        get: (target, key) => (key in target ? target[key]
            : () => { if (key === 'fill' || key === 'stroke' || key === 'fillRect') painted++; }),
        set: (target, key, value) => { target[key] = value; return true; },
    });
    for (const sky of SKIES) {
        for (const night of [false, true]) {
            painted = 0;
            drawSky(ctx, sky, night, 0, 0, 30);
            assert.ok(painted > 0, sky);
        }
    }
    const look = { font: 'sans', textColor: '#212529', backgroundColor: '#ffffff', backgroundOpacity: 90, accent: '#0072c6' };
    const badge = (temp) => ({ sky: 'rain', night: false, temp, mix: 1, from: null });
    assert.equal(badgeLayout(ctx, badge(9), look).w, badgeLayout(ctx, badge(-12), look).w);
    assert.ok(badgeLayout(ctx, badge(null), look).w < badgeLayout(ctx, badge(9), look).w);
    assert.deepEqual([temperatureText(-3), temperatureText(0), temperatureText(null)], ['−3°', '0°', '']);
    painted = 0;
    drawUmbrella(ctx, 0, 0, { open: 0 });
    assert.equal(painted, 0);
    drawUmbrella(ctx, 0, 0, { open: 0.5, wind: 60 });
    assert.ok(painted > 0);
    ctx.globalAlpha = 1;
    drawWeatherBadge(ctx, badge(9), badgeLayout(ctx, badge(9), look), look, 0, 0);
    assert.equal(ctx.globalAlpha, 1);
});
