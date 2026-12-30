// Météo d'un parcours (static/js/parcours_weather.mjs) : lecture du relevé,
// corrections, résumé d'une journée et piste de la pastille.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    badgeAt, buildWeatherTrack, daySlots, daySummary, fixedWeather, localMinutes,
    normalizeWeatherSettings, SKIES, slotOf, weatherAt, wetSky, withFix,
} from '../../static/js/parcours_weather.mjs';
import { badgeLayout, drawSky, drawWeatherBadge } from '../../static/js/parcours_weather_draw.mjs';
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
        { enabled: false, badge: 'top_left', ambience: 'normal', light: true, fixes: {} });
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
        { sky: 'clear', min: 8, max: 16, wet: { sky: 'rain', slot: 'afternoon' } });
    assert.equal(daySummary(timeline, 1, resolve), null);
    // Pluie dominante : c'est le temps de la journée, plus une mention.
    assert.deepEqual(daySummary(timeline, 0, () => ({ sky: 'rain', temp: -0.2, night: false })),
        { sky: 'rain', min: 0, max: 0, wet: null });
    // À plusieurs moments : sans moment.
    const twice = (_s, _d, m) => ({ sky: (m > 700 && m < 740) ? 'snow' : 'overcast', temp: null });
    assert.deepEqual(daySummary(timeline, 0, twice), { sky: 'overcast', min: null, max: null, wet: { sky: 'snow', slot: null } });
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
    drawWeatherBadge(ctx, badge(9), badgeLayout(ctx, badge(9), look), look, 0, 0);
    assert.equal(ctx.globalAlpha, 1);
});
