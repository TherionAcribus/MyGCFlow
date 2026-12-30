// Ambiance météo d'un parcours (static/js/parcours_ambience.mjs et
// parcours_ambience_draw.mjs) : soleil, lumière, temps à peindre, dessin
// reproductible.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ambienceAt, lightAt, lightClockAt, showcaseQ, sunPosition } from '../../static/js/parcours_ambience.mjs';
import { createPuffs, drawAir, drawGround, drawLight, lightningAt } from '../../static/js/parcours_ambience_draw.mjs';
import { buildWeatherTrack, fixedWeather, weatherAt } from '../../static/js/parcours_weather.mjs';
import { buildParcoursTimeline, headAt } from '../../static/js/parcours_timeline.mjs';
import { lightingAt } from '../../static/js/survol3d_camera.mjs';

const near = (a, b, eps, label) => assert.ok(Math.abs(a - b) <= eps, `${label} : ${a} au lieu de ${b}`);

test('soleil : hauteur et azimut', () => {
    // Midi solaire à l'équinoxe, sur l'équateur : au zénith.
    near(sunPosition(Date.UTC(2024, 2, 20, 12, 7) / 1000, 0, 0).altitude, 90, 0.5, 'équinoxe');
    // Paris, solstice d'été : lever vers 03:47 UTC au nord-est (−0,83° au
    // lever officiel), coucher vers 19:58 UTC au nord-ouest.
    const rise = sunPosition(Date.UTC(2024, 5, 20, 3, 47) / 1000, 48.857, 2.352);
    near(rise.altitude, -0.83, 0.4, 'lever');
    near(rise.azimuth, 51.6, 0.6, 'azimut du lever');
    const set = sunPosition(Date.UTC(2024, 5, 20, 19, 58) / 1000, 48.857, 2.352);
    near(set.altitude, -0.83, 0.4, 'coucher');
    near(set.azimuth, 308.4, 0.6, 'azimut du coucher');
    // Hémisphère sud, midi de décembre : haut dans le ciel, au nord.
    const sydney = sunPosition(Date.UTC(2024, 11, 21, 2) / 1000, -33.86, 151.21);
    near(sydney.altitude, 79.6, 1, 'Sydney');
});

const track = (altitude, { sky = 'clear', east = false } = {}) => ({
    temps: [10, 10], runs: [{ fromQ: 0, sky, night: false, wind: 0 }], sun: [{ altitude, east }, { altitude, east }],
});

test('lumière : rien en plein jour, dorée au ras de l’horizon, nuit ensuite', () => {
    assert.equal(lightAt(track(40), 0), null);
    const golden = lightAt(track(2), 0);
    assert.ok(golden.warm > 0.9 && golden.dark === 0);
    const dusk = lightAt(track(-4), 0);
    assert.ok(dusk.warm > 0 && dusk.dark > 0.2 && dusk.dark < 0.6);
    const night = lightAt(track(-20), 0);
    assert.deepEqual([night.warm, night.dark], [0, 1]);
    // Sous la pluie, pas de soleil doré ; la nuit tombe quand même.
    assert.ok(lightAt(track(2, { sky: 'rain' }), 0).warm < 0.25);
    assert.equal(lightAt(track(-20, { sky: 'rain' }), 0).dark, 1);
    assert.equal(lightAt({ temps: [1], runs: [{ fromQ: 0, sky: 'rain' }], sun: [null] }, 0), null);
});

test('vue 3D : le soleil mène l’éclairage, matin et soir', () => {
    assert.equal(lightingAt(lightClockAt(track(45), 0)).tintOpacity, 0);
    assert.equal(lightingAt(lightClockAt(track(45, { east: true }), 0)).tintOpacity, 0);
    near(lightClockAt(track(2, { east: true }), 0), 390, 0.01, 'matin');
    near(lightClockAt(track(2), 0), 19.5 * 60, 0.01, 'soir');
    near(lightClockAt(track(-6), 0), 21 * 60, 0.01, 'crépuscule');
    assert.ok(lightingAt(lightClockAt(track(-30), 0)).tintOpacity > 0.4);
    assert.equal(lightClockAt({ sun: [null] }, 0), null);
});

test('temps à peindre : fondu entre deux passages, ciel clair muet', () => {
    const t = { temps: new Array(60).fill(0), sun: [], runs: [
        { fromQ: 0, sky: 'clear', wind: 3 }, { fromQ: 20, sky: 'rain', wind: 12 }, { fromQ: 40, sky: 'snow', wind: 0 }] };
    assert.deepEqual(ambienceAt(t, 10), []);
    assert.deepEqual(ambienceAt(t, 22, 8), [{ sky: 'rain', weight: 0.25, wind: 12, seed: 1 }]);
    assert.deepEqual(ambienceAt(t, 42, 8).map((l) => [l.sky, l.weight]), [['rain', 0.75], ['snow', 0.25]]);
    assert.deepEqual(ambienceAt(null, 3), []);
    // Essai depuis les réglages : la neige avant la pluie, après l'ouverture.
    assert.equal(showcaseQ(t), 40);
    assert.equal(showcaseQ(t, { fromQ: 45 }), 45);
    assert.equal(showcaseQ(t, { ambience: false }), null);
});

test('vent : composante est-ouest, gardée par une correction', () => {
    const start = Date.UTC(2024, 7, 14, 0) / 1000;
    const fill = (v) => new Array(24).fill(v);
    const cell = {
        timezone: 'UTC', offset: 0, elevation: 0, time: fill(0).map((_, h) => start + h * 3600),
        temp: fill(10), code: fill(0), precip: fill(0), snow: fill(0), cloud: fill(0), isDay: fill(1),
        wind: fill(20), windDir: fill(270), sunrise: null, sunset: null,
    };
    const west = weatherAt(cell, '2024-08-14', 600);
    near(west.wind, 20, 1e-9, 'vent d’ouest');
    assert.equal(west.utc, start + 36000);
    const fixed = fixedWeather(west, { '2024-08-14': { morning: { sky: 'rain' } } }, '2024-08-14', 600);
    assert.deepEqual([fixed.sky, fixed.wind, fixed.utc], ['rain', west.wind, west.utc]);
});

test('piste : d’une journée à l’autre, le soleil glisse sans sauter', () => {
    const stop = (key, minutes) => ({ key, kind: 'find', lat: 45, lon: 6, arrivalMin: minutes, visitMin: 10, confidence: 'anchored' });
    const timeline = buildParcoursTimeline({ days: [
        { date: '2024-08-14', excluded: [], stops: [stop('A', 1200), stop('B', 1350)] },
        { date: '2024-08-15', excluded: [], stops: [stop('C', 600)] }] }, {});
    const resolve = (_s, date, minutes) => ({ sky: 'rain', temp: 10, night: false, wind: 8, utc: Date.parse(`${date}T00:00:00Z`) / 1000 + minutes * 60 });
    const built = buildWeatherTrack(timeline, resolve, 5);
    assert.equal(built.runs[0].wind, 8);
    const night = timeline.legs.find((leg) => leg.night);
    const inside = [];
    for (let q = Math.ceil(night.startQ); q <= night.endQ; q++) if (headAt(timeline, q).leg >= 0) inside.push(built.sun[q].altitude);
    assert.ok(inside[0] < 0 && inside.at(-1) > 20);
    for (let i = 1; i < inside.length; i++) assert.ok(Math.abs(inside[i] - inside[i - 1]) < 10, `saut de ${inside[i] - inside[i - 1]}°`);
});

test('éclairs : au plus deux pulsations par période, jamais trois par seconde', () => {
    const rises = [];
    let before = 0;
    for (let i = 0; i < 60 * 60; i++) {
        const flash = lightningAt(i / 60)?.flash || 0;
        if (flash > before + 0.2) rises.push(i / 60);
        before = flash;
    }
    assert.ok(rises.length > 10);
    for (const at of rises) assert.ok(rises.filter((r) => r >= at && r < at + 1).length <= 2);
});

// Contexte factice : note chaque appel et chaque réglage.
function recorder(width = 1280, height = 720) {
    const log = [];
    const target = { canvas: { width, height }, globalAlpha: 1 };
    const gradient = { addColorStop: () => {} };
    return { log, ctx: new Proxy(target, {
        get: (o, key) => (key in o ? o[key] : (...args) => {
            log.push([key, ...args.map((a) => (typeof a === 'number' ? +a.toFixed(4) : typeof a))]);
            return key.startsWith('create') ? gradient : undefined;
        }),
        set: (o, key, value) => { o[key] = value; return true; },
    }) };
}
const puff = createPuffs(() => ({ getContext: () => recorder().ctx }));
const paint = (sky, options, size) => {
    const { ctx, log } = recorder(...(size || []));
    const layers = [{ sky, weight: 1, wind: 20, seed: 1 }];
    drawGround(ctx, layers, { puff, ...options });
    return { log, ...drawAir(ctx, layers, { puff, ...options }) };
};

test('dessin : même instant, même image ; un autre instant, une autre', () => {
    for (const sky of ['partly', 'overcast', 'fog', 'drizzle', 'rain', 'heavy_rain', 'snow', 'thunder']) {
        assert.deepEqual(paint(sky, { time: 7.5 }).log, paint(sky, { time: 7.5 }).log, sky);
        assert.notDeepEqual(paint(sky, { time: 7.5 }).log, paint(sky, { time: 8 }).log, sky);
    }
});

test('dessin : densité par surface d’écran, plafonnée, mouvement réduit', () => {
    const base = paint('rain', { time: 1 }).items;
    assert.ok(base > 300);
    // Vidéo deux fois plus fine : mêmes gouttes, deux fois plus grandes.
    assert.equal(paint('rain', { time: 1, ratio: 2 }, [2560, 1440]).items, base);
    assert.ok(paint('rain', { time: 1, strength: 0.55 }).items < base);
    assert.ok(paint('heavy_rain', { time: 1, strength: 1.5 }, [7680, 4320]).items <= 4001);
    // Figé : aucun éclair, quel que soit l'instant.
    for (let t = 0; t < 40; t += 0.05) assert.equal(paint('thunder', { time: t, still: true }, [100, 100]).flash, 0);
});

test('dessin : la lampe n’éclaire que la nuit, jamais pendant le sommeil', () => {
    const lamps = (light, options) => {
        const { ctx, log } = recorder();
        drawLight(ctx, light, options);
        return log.filter(([name]) => name === 'createRadialGradient').length;
    };
    assert.equal(lamps({ dark: 1, warm: 0 }, { head: [10, 10] }), 2);
    assert.equal(lamps({ dark: 1, warm: 0 }, { head: [10, 10], nightAlpha: 0.52 }), 0);
    assert.equal(lamps({ dark: 0, warm: 1 }, { head: [10, 10] }), 0);
    assert.equal(lamps(null, { head: [10, 10], nightAlpha: 0.5 }), 0);
});
