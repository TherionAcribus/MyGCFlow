// Météo d'un parcours (static/js/parcours_weather.mjs) : lecture du relevé,
// corrections, résumé d'une journée et piste de la pastille.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    badgeAt, buildWeatherTrack, daySlots, daySummary, dayTimeEstimated, fixedWeather, fromDisplayUnit,
    LEG_SAMPLE_KM, LEG_SAMPLE_MAX, legTemperatures, legWeatherSamples, legWaypoints, localMinutes,
    normalizeTemperatureUnit, normalizeWeatherAppearance, normalizeWeatherSettings, SKIES, slotOf, stopWeathers,
    temperatureAt, temperatureCurve,
    temperatureInputRange, temperatureRangeText, temperatureTrailSegmentCount, temperatureTrailSegmentTones,
    toDisplayUnit, trackWeatherAt, tripSummary, umbrellaAt,
    wallMinutes, weatherAt, wetSky, withFix, withStopFix, zoneOffsetMinutes,
} from '../../static/js/parcours_weather.mjs';

// Le formatage des bilans (skyDaysText, tripTextOf) vit dans
// parcours_weather_ui.mjs, qui importe notifications.js — son chargement
// instancie le gestionnaire de toasts. Même stub minimal que
// parcours_labels.test.mjs ; sans globalThis.t, t() renvoie le msgid
// français substitué — exactement ce qu'il faut pour vérifier le format.
globalThis.document = {
    documentElement: { lang: 'fr' },
    createElement: () => ({}),
    body: { appendChild: () => {} },
};
const { skyDaysText, tripTextOf } = await import('../../static/js/parcours_weather_ui.mjs');
import { drawSky, temperatureText } from '../../static/js/parcours_sky_draw.mjs';
import {
    badgeLayout, drawTemperatureLegend, drawUmbrella, drawWeatherBadge, temperatureLegendLayout,
} from '../../static/js/parcours_weather_draw.mjs';
import { TEMPERATURE_SCALE } from '../../static/js/parcours_style.mjs';
import { sunPosition } from '../../static/js/parcours_ambience.mjs';
import { buildParcoursTimeline, headAt, legQuantumAtProgress, PACE_PROPORTIONAL } from '../../static/js/parcours_timeline.mjs';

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

test('unités de température : conversion arrondie, bornes et texte de plage', () => {
    assert.equal(normalizeTemperatureUnit('f'), 'f');
    assert.equal(normalizeTemperatureUnit('kelvin'), 'c');
    assert.deepEqual([toDisplayUnit(24, 'c'), toDisplayUnit(24, 'f'), toDisplayUnit(-40, 'f'), toDisplayUnit(0, 'f')],
        [24, 75, -40, 32]);
    assert.equal(toDisplayUnit(null, 'f'), null);
    assert.equal(toDisplayUnit(NaN, 'f'), null);
    assert.deepEqual([fromDisplayUnit(24, 'c'), fromDisplayUnit(75, 'f'), fromDisplayUnit(32, 'f'), fromDisplayUnit(-40, 'f')],
        [24, 24, 0, -40]);
    assert.equal(fromDisplayUnit(null, 'f'), null);
    assert.deepEqual(temperatureInputRange('c'), { min: -60, max: 60 });
    assert.deepEqual(temperatureInputRange('f'), { min: -76, max: 140 });
    assert.equal(temperatureRangeText(14, 24, 'c'), '14 → 24°');
    assert.equal(temperatureRangeText(14, 24, 'f'), '57 → 75°');
    assert.equal(temperatureRangeText(24, 24, 'f'), '75°');
    assert.equal(temperatureRangeText(-3, -3, 'c'), '−3°');
    assert.equal(temperatureRangeText(null, null, 'f'), '');
    // L'aller-retour est arrondi dans les deux sens : jamais exactement
    // garanti, mais borné à un degré Celsius (documenté).
    for (let celsius = -60; celsius <= 60; celsius++) {
        assert.ok(Math.abs(fromDisplayUnit(toDisplayUnit(celsius, 'f'), 'f') - celsius) <= 1, `${celsius} °C`);
    }
});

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
    assert.deepEqual(normalizeWeatherSettings({ enabled: 'oui', badge: 'milieu', fixes: [], stop_fixes: [] }),
        { enabled: false, badge: 'top_left', ambience: 'normal', light: true, umbrella: true, fixes: {}, stop_fixes: {} });
    // Les corrections d'étapes sont conservées comme celles des moments.
    const kept = normalizeWeatherSettings({ stop_fixes: { GC1: { sky: 'rain' } } });
    assert.deepEqual(kept.stop_fixes, { GC1: { sky: 'rain' } });
});

test('apparence météo globale : quatre clés validées une à une', () => {
    assert.deepEqual(normalizeWeatherAppearance(null),
        { badge: 'top_left', ambience: 'normal', light: true, umbrella: true });
    assert.deepEqual(normalizeWeatherAppearance({
        badge: 'bottom_right', ambience: 'strong', light: false, umbrella: false,
        enabled: true, fixes: { [DATE]: {} },
    }), { badge: 'bottom_right', ambience: 'strong', light: false, umbrella: false });
    assert.deepEqual(normalizeWeatherAppearance({ badge: 'milieu', ambience: 'light', light: 'oui', umbrella: 0 }),
        { badge: 'top_left', ambience: 'light', light: true, umbrella: true });
});

test('withStopFix : miroir de withFix, sans entrée vide ni mutation', () => {
    let fixes = withStopFix({}, 'GC1', { sky: 'rain' });
    fixes = withStopFix(fixes, 'GC1', { temp: 8 });
    assert.deepEqual(fixes, { GC1: { sky: 'rain', temp: 8 } });
    const before = withStopFix(fixes, 'GC2', { sky: 'snow' });
    // Effacer les deux valeurs retire l'entrée, pas les autres étapes.
    assert.deepEqual(withStopFix(before, 'GC1', { sky: null, temp: null }), { GC2: { sky: 'snow' } });
    assert.deepEqual(before, { GC1: { sky: 'rain', temp: 8 }, GC2: { sky: 'snow' } });
    assert.deepEqual(withStopFix(undefined, 'GC1', { sky: null }), {});
});

test('corrections d’étape : fenêtre de visite inclusive, rien en dehors', () => {
    const raw = { sky: 'clear', temp: 20, night: false };
    const stop = { key: 'GC1', arrivalMin: 600, visitMin: 30 };
    const stopFixes = { GC1: { sky: 'rain', temp: 5 } };
    const at = (minutes, options = {}) => fixedWeather(raw, null, DATE, minutes, { stop, stopFixes, ...options });
    // Bornes incluses : de l'arrivée au départ.
    assert.equal(at(600).sky, 'rain');
    assert.equal(at(615).sky, 'rain');
    assert.equal(at(630).temp, 5);
    // Hors fenêtre : avant l'arrivée, après le départ — le relevé nu, inchangé.
    assert.equal(at(599), raw);
    assert.equal(at(631), raw);
    // Fenêtre dégénérée (visitMin absent) : la minute d'arrivée exacte seulement.
    const bare = { key: 'GC1', arrivalMin: 600 };
    assert.equal(fixedWeather(raw, null, DATE, 600, { stop: bare, stopFixes }).sky, 'rain');
    assert.equal(fixedWeather(raw, null, DATE, 601, { stop: bare, stopFixes }), raw);
    // Sans clé, sans stopFixes ou sans heure d'arrivée : jamais de correction.
    assert.equal(fixedWeather(raw, null, DATE, 615, { stop: { ...stop, key: undefined }, stopFixes }), raw);
    assert.equal(fixedWeather(raw, null, DATE, 615, { stop, stopFixes: null }), raw);
    assert.equal(fixedWeather(raw, null, DATE, 615, { stop: { ...stop, arrivalMin: NaN }, stopFixes }), raw);
    // L'appel à quatre arguments est strictement celui d'avant les étapes.
    assert.equal(fixedWeather(raw, null, DATE, 615), raw);
});

test('corrections d’étape : priorité champ par champ sur le moment et le relevé', () => {
    const raw = { sky: 'clear', temp: 20, night: false };
    const stop = { key: 'GC1', arrivalMin: 600, visitMin: 30 };
    const fixes = { [DATE]: { morning: { sky: 'snow', temp: 12 } } };
    // L'étape corrige le ciel seul : le ciel de l'étape et la température du
    // moment s'appliquent ensemble.
    const skyOnly = fixedWeather(raw, fixes, DATE, 615, { stop, stopFixes: { GC1: { sky: 'rain' } } });
    assert.equal(skyOnly.sky, 'rain');
    assert.equal(skyOnly.temp, 12);
    // L'étape corrige la température seule : inversement.
    const tempOnly = fixedWeather(raw, fixes, DATE, 615, { stop, stopFixes: { GC1: { temp: 3 } } });
    assert.equal(tempOnly.sky, 'snow');
    assert.equal(tempOnly.temp, 3);
    // Hors fenêtre, le moment reprend seul la main. 10:40 : plateau du
    // matin — à 11:40, la correction glisserait déjà vers le relevé (rampe
    // d'une heure avant midi).
    const out = fixedWeather(raw, fixes, DATE, 640, { stop, stopFixes: { GC1: { sky: 'rain', temp: 3 } } });
    assert.deepEqual(out, { sky: 'snow', temp: 12, night: false });
    // Sans relevé ni moment, la correction d'étape porte tout — la nuit est
    // estimée comme pour une correction de moment.
    assert.deepEqual(fixedWeather(null, null, DATE, 615, { stop, stopFixes: { GC1: { sky: 'rain' } } }),
        { sky: 'rain', temp: null, night: false });
});

// Mesuré constant, passé minute par minute : la rampe lit le mesuré à
// l'instant, pas une moyenne — ici il est plat, les comptes sont exacts.
const measuredAt = (temp) => ({ sky: 'clear', temp, night: false });

test('glissement aux bornes : un seul côté corrigé, rampe dans le créneau corrigé', () => {
    // Après-midi corrigé à 25°, mesuré 15° : l'exemple de la conception.
    const fixes = { [DATE]: { afternoon: { temp: 25 } } };
    const at = (minutes) => fixedWeather(measuredAt(15), fixes, DATE, minutes).temp;
    // Avant midi, le matin n'est pas corrigé : le mesuré nu, objet inchangé.
    const before = measuredAt(15);
    assert.equal(fixedWeather(before, fixes, DATE, 719), before);
    // À la borne exacte, le mesuré — continuité avec le côté non corrigé.
    assert.equal(at(720), 15);
    // La rampe monte dans l'après-midi : moitié à 12:30, pleine à 13:00.
    assert.equal(at(750), 20);
    assert.equal(at(780), 25);
    // Plateau jusqu'à une heure avant 18 h, puis rampe symétrique vers la
    // borne : moitié à 17:30, mesuré à 18:00 — et le soir n'est pas corrigé.
    assert.equal(at(1020), 25);
    assert.equal(at(1050), 20);
    assert.equal(at(1080), 15);
    assert.equal(fixedWeather(before, fixes, DATE, 1081), before);
    // Continuité exacte de part et d'autre des deux bornes.
    for (const boundary of [720, 1080]) {
        const justBefore = fixedWeather(measuredAt(15), fixes, DATE, boundary - 0.001);
        const justAfter = fixedWeather(measuredAt(15), fixes, DATE, boundary + 0.001);
        assert.ok(Math.abs(justAfter.temp - justBefore.temp) < 0.01, `borne ${boundary}`);
    }
});

test('glissement aux bornes : deux côtés corrigés, zone centrée sans le mesuré', () => {
    // Matin 15°, après-midi 25° : interpolation de 11:00 à 13:00, 20° à
    // midi pile — le mesuré (ici 3°, volontairement très différent) n'y
    // entre jamais : y revenir à la borne serait un pic parasite.
    const fixes = { [DATE]: { morning: { temp: 15 }, afternoon: { temp: 25 } } };
    const at = (minutes) => fixedWeather(measuredAt(3), fixes, DATE, minutes).temp;
    assert.equal(at(660), 15);           // début de zone : plateau du matin
    assert.equal(at(690), 17.5);
    assert.equal(at(720), 20);           // midi pile : la moitié
    assert.equal(at(750), 22.5);
    assert.equal(at(780), 25);           // fin de zone : plateau de l'après-midi
    // Continuité exacte à la borne, lue des deux côtés.
    const leftSide = fixedWeather(measuredAt(3), fixes, DATE, 719.999).temp;
    const rightSide = fixedWeather(measuredAt(3), fixes, DATE, 720.001).temp;
    assert.ok(Math.abs(leftSide - 20) < 0.01 && Math.abs(rightSide - 20) < 0.01, `${leftSide} / ${rightSide}`);
    // Sans aucun mesuré, la zone centrée glisse quand même — elle n'en a
    // pas besoin.
    assert.equal(fixedWeather(null, fixes, DATE, 720).temp, 20);
});

test('glissement aux bornes : minuit est une borne simple, jamais deux côtés', () => {
    // Matin corrigé à 15°, mesuré 10° : la rampe descend vers minuit, même
    // si la veille ou le lendemain seraient corrigés — l'autre côté de
    // minuit est une autre date, jamais regardée.
    const fixes = { [DATE]: { morning: { temp: 15 }, evening: { temp: 20 } } };
    const at = (minutes) => fixedWeather(measuredAt(10), fixes, DATE, minutes).temp;
    assert.equal(at(0), 10);             // minuit exact : le mesuré
    assert.equal(at(30), 12.5);          // moitié de la rampe
    assert.equal(at(60), 15);            // plateau du matin
    assert.equal(at(600), 15);
    // En fin de journée, la rampe du soir descend vers minuit de même.
    assert.equal(at(1380), 20);          // plateau du soir
    assert.equal(at(1410), 15);          // 23:30 : moitié entre 20 et le mesuré
    assert.ok(Math.abs(at(1439) - 10 - (20 - 10) / 60) < 1e-9, String(at(1439)));
});

test('glissement aux bornes : soir corrigé seul, rampe après 18 h', () => {
    const fixes = { [DATE]: { evening: { temp: 20 } } };
    const at = (minutes) => fixedWeather(measuredAt(10), fixes, DATE, minutes).temp;
    // La rampe monte dans le soir seul : l'après-midi garde le mesuré nu.
    const before = measuredAt(10);
    assert.equal(fixedWeather(before, fixes, DATE, 1079), before);
    assert.equal(at(1080), 10);
    assert.equal(at(1110), 15);
    assert.equal(at(1140), 20);
    assert.equal(at(1300), 20);          // plateau
});

test('glissement aux bornes : trois créneaux corrigés, plateaux et zones centrées', () => {
    const fixes = { [DATE]: { morning: { temp: 10 }, afternoon: { temp: 20 }, evening: { temp: 14 } } };
    const at = (minutes) => fixedWeather(measuredAt(3), fixes, DATE, minutes).temp;
    // Plateau de l'après-midi entre les deux zones centrées : 13:00 à 17:00.
    assert.equal(at(780), 20);
    assert.equal(at(900), 20);
    assert.equal(at(1020), 20);
    // Zone centrée de 18 h : de 17:00 (plateau 20°) à 19:00 (plateau 14°),
    // 17° à 18 h pile.
    assert.equal(at(1080), 17);
    assert.equal(at(1050), 18.5);
    assert.equal(at(1110), 15.5);
    assert.equal(at(1140), 14);
});

test('glissement aux bornes : la correction d’étape prime et ne glisse pas', () => {
    // Même à la borne exacte et dans la zone de rampe, la température de
    // l'étape vaut à plat — courte et précise par nature.
    const fixes = { [DATE]: { afternoon: { temp: 25 } } };
    const stop = { key: 'GC1', arrivalMin: 700, visitMin: 120 };   // 11:40 → 13:40
    const stopFixes = { GC1: { temp: 3 } };
    const at = (minutes) => fixedWeather(measuredAt(15), fixes, DATE, minutes, { stop, stopFixes }).temp;
    assert.equal(at(720), 3);            // borne exacte : pas de mesuré
    assert.equal(at(750), 3);            // cœur de rampe : pas de moitié
    assert.equal(at(700), 3);
    // La fenêtre passée, la rampe du moment reprend la main.
    assert.equal(at(830), 25);           // 13:50, hors fenêtre, plateau
});

test('glissement aux bornes : ciel seul sans effet, mesuré absent, Celsius partout', () => {
    // Correction de ciel sans température : la température reste le mesuré,
    // même dans ce qui serait une zone de rampe — le ciel, lui, saute.
    const skyOnly = { [DATE]: { afternoon: { sky: 'snow' } } };
    const at750 = fixedWeather(measuredAt(15), skyOnly, DATE, 750);
    assert.equal(at750.sky, 'snow');
    assert.equal(at750.temp, 15);
    assert.equal(fixedWeather(measuredAt(15), skyOnly, DATE, 719).sky, 'clear');
    // Sans mesuré, la rampe d'un côté seul n'a rien à quoi se raccorder :
    // la correction vaut à plat, y compris à la borne exacte.
    const fixes = { [DATE]: { afternoon: { temp: 25 } } };
    assert.equal(fixedWeather(null, fixes, DATE, 720).temp, 25);
    assert.equal(fixedWeather(null, fixes, DATE, 750).temp, 25);
    // Le glissement se calcule en Celsius, comme le stockage : 20 °C au
    // milieu de la rampe valent 68 °F une fois convertis — l'unité
    // d'affichage ne change rien au calcul.
    assert.equal(fixedWeather(measuredAt(15), fixes, DATE, 750).temp, 20);
    assert.equal(toDisplayUnit(20, 'f'), 68);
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
    // Fahrenheit : l'échelle et le curseur restent calculés en Celsius,
    // seuls les textes sont convertis (−10 °C = 14 °F, 35 °C = 95 °F).
    const layoutF = temperatureLegendLayout(ctx, look, { ratio: 1, title: 'Température', temp: 24, unit: 'f' });
    assert.equal(layoutF.tempText, '75°');
    assert.equal(layoutF.lowText, '14°');
    assert.equal(layoutF.highText, '95°');
    assert.equal(layoutF.low, layout.low);
    assert.equal(layoutF.high, layout.high);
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
    // Le dessin convertit la valeur passée (en °C), même si elle diffère de
    // celle qui a servi à mesurer la géométrie.
    drawTemperatureLegend(ctx, layoutF, look, 20, 30, { temp: 15 });
    assert.ok(texts.some(([text]) => text === '59°'));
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

// Une journée d'un seul long trajet en ligne droite : A (lon 6.0) → B
// (lon 4.6), 100 km en voiture de 9:00 à 15:00.
function longLegTimeline({ km = 100, mode = 'car', path = null, secondDay = false, pace = null } = {}) {
    const stop = (key, minutes, lon, lat = 45) => ({
        key, kind: 'find', lat, lon, arrivalMin: minutes, visitMin: 10, confidence: 'anchored',
    });
    const day = {
        date: '2024-08-14', excluded: [],
        stops: [stop('A', 540, 6.0), stop('B', 900, 4.6)],
        legs: [{ from: 'A', to: 'B', km, mode, minutes: 300 }],
    };
    const days = [day];
    if (secondDay) days.push({ date: '2024-08-15', excluded: [], stops: [stop('C', 540, 2.0)] });
    const options = {
        ...(path ? { legPaths: new Map([['A>B', path]]) } : {}),
        ...(pace ? { pace } : {}),
    };
    return buildParcoursTimeline({ days }, options);
}

// Ciel de la piste à un quantum (le dernier passage ouvert).
function skyAt(track, q) {
    let run = track.runs[0] || null;
    for (const candidate of track.runs) if (candidate.fromQ <= q) run = candidate;
    return run?.sky ?? null;
}

// Quanta passés dans le premier trajet, avec leur progression (0..1).
function legProgress(timeline, legIndex = 0) {
    const leg = timeline.legs[legIndex];
    const rows = [];
    for (let q = Math.ceil(leg.startQ); q <= leg.endQ; q++) {
        const head = headAt(timeline, q);
        if (head.leg === legIndex) rows.push([q, head.progress]);
    }
    return rows;
}

test('échantillons des trajets : nombre, répartition, date, mémoïsation', () => {
    const timeline = longLegTimeline();
    const [samples] = legWeatherSamples(timeline);
    // 100 km / 20 km → 5 points, également répartis en distance (f = i/(n+1)).
    assert.equal(Math.floor(100 / LEG_SAMPLE_KM), 5);
    assert.equal(samples.length, 5);
    assert.deepEqual(samples.map((s) => s.f), [1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6]);
    // En ligne droite : la longitude décroît linéairement de 6.0 à 4.6.
    for (const s of samples) {
        assert.ok(Math.abs(s.lon - (6.0 - 1.4 * s.f)) < 1e-9, `lon ${s.lon}`);
        assert.ok(Math.abs(s.lat - 45) < 1e-9);
        assert.equal(s.date, '2024-08-14');
    }
    // Plafond : 300 km en donneraient 15, borné à LEG_SAMPLE_MAX.
    const far = longLegTimeline({ km: 300 });
    const capped = legWeatherSamples(far)[0];
    assert.equal(capped.length, LEG_SAMPLE_MAX);
    assert.deepEqual([capped[0].f, capped.at(-1).f], [1 / (LEG_SAMPLE_MAX + 1), LEG_SAMPLE_MAX / (LEG_SAMPLE_MAX + 1)]);
    // Mémoïsée par chronologie : même tableau, positions au bit près identiques.
    assert.equal(legWeatherSamples(timeline), legWeatherSamples(timeline));
});

test('échantillons des trajets : le chemin réel est suivi quand il existe', () => {
    // Chemin en L : le premier bras monte au nord, le second part à l'ouest.
    const path = [[6.0, 45], [6.0, 45.5], [5.4, 45.5]];
    const timeline = longLegTimeline({ path });
    const samples = legWeatherSamples(timeline)[0];
    assert.ok(samples.length > 0);
    // Les points de la première moitié du chemin sont sur le bras vertical
    // (lon 6.0), ceux de la seconde sur le bras horizontal (lat 45.5) —
    // jamais sur la ligne droite A→B.
    const first = samples[0];
    const last = samples.at(-1);
    assert.ok(Math.abs(first.lon - 6.0) < 1e-9 && first.lat > 45.01, `vertical ${first.lon},${first.lat}`);
    assert.ok(Math.abs(last.lat - 45.5) < 1e-9 && last.lon < 5.99, `horizontal ${last.lon},${last.lat}`);
    // La ligne droite donnerait des positions très différentes.
    const straight = legWeatherSamples(longLegTimeline())[0];
    assert.ok(Math.abs(first.lat - straight[0].lat) > 0.05);
});

test('échantillons des trajets : exclus la nuit, les vols, les trajets courts', () => {
    // Trajet court : 19 km → 0 point, entrée null (pas de tableau vide).
    assert.equal(legWeatherSamples(longLegTimeline({ km: 19 }))[0], null);
    assert.equal(legWeatherSamples(longLegTimeline({ km: 20 }))[0].length, 1);
    // Vol : la météo au sol le long de l'arc n'a pas de sens.
    assert.equal(legWeatherSamples(longLegTimeline({ km: 300, mode: 'plane' }))[0], null);
    // Deux journées : le trajet de jour est échantillonné, celui de nuit non.
    const twoDays = longLegTimeline({ secondDay: true });
    const samples = legWeatherSamples(twoDays);
    assert.equal(samples.length, twoDays.legs.length);
    const nightIndex = twoDays.legs.findIndex((leg) => leg.night);
    assert.ok(nightIndex > 0);
    assert.equal(samples[nightIndex], null);
    assert.ok(samples[0].length > 0);
});

test('piste échantillonnée : le ciel change à la frontière du point le plus proche', () => {
    const timeline = longLegTimeline();
    // Pluie au milieu du trajet seulement (lon 4.9 à 5.6) : les deux étapes
    // sont au sec — sans échantillons, cette averse n'apparaîtrait jamais.
    const resolve = (s) => ({
        sky: s.lon >= 4.9 && s.lon <= 5.6 ? 'rain' : 'clear',
        temp: 20, night: false, utc: Date.parse('2024-08-14T10:00:00Z') / 1000,
    });
    const track = buildWeatherTrack(timeline, resolve, 1);
    const rows = legProgress(timeline);
    // Zone de pluie attendue : échantillons f = 2/6, 3/6, 4/6 (lon 5.53, 5.3,
    // 5.07). Leur territoire va du milieu de la paire [1/6, 2/6] — progress
    // 0.25 — au milieu de la paire [4/6, 5/6] — progress 0.75. Pas à mi-trajet.
    const firstRain = rows.find(([q]) => skyAt(track, q) === 'rain');
    const lastRain = rows.findLast(([q]) => skyAt(track, q) === 'rain');
    assert.ok(firstRain, 'la pluie du milieu de trajet apparaît');
    assert.ok(firstRain[1] > 0.15 && firstRain[1] < 0.35, `frontière à ${firstRain[1]}, pas à mi-trajet`);
    assert.ok(lastRain[1] > 0.65 && lastRain[1] < 0.85, `sortie à ${lastRain[1]}`);
    // À mi-trajet, il pleut — l'ancienne lecture aux étapes gardait le sec.
    const middle = rows.find(([, p]) => p >= 0.45 && p <= 0.55);
    assert.equal(skyAt(track, middle[0]), 'rain');
    // Aux bouts du trajet, le ciel des étapes.
    assert.equal(skyAt(track, rows[0][0]), 'clear');
    assert.equal(skyAt(track, rows.at(-1)[0]), 'clear');
});

test('piste échantillonnée : la température glisse par morceaux', () => {
    const timeline = longLegTimeline();
    // 20° aux étapes, 2° aux échantillons : entre les deux, l'interpolation
    // se fait morceau par morceau — pas d'une étape à l'autre en une fois.
    const resolve = (s) => ({
        sky: 'clear', temp: (s.lon === 6.0 || s.lon === 4.6) ? 20 : 2, night: false,
    });
    const track = buildWeatherTrack(timeline, resolve, 1);
    const rows = legProgress(timeline);
    // Au cœur du trajet (paire [2/6, 3/6], les deux échantillons à 2°) : 2°
    // exactement — l'ancienne interpolation d'étape à étape aurait gardé 20°.
    const heart = rows.filter(([, p]) => p >= 1 / 3 && p <= 0.5);
    assert.ok(heart.length > 0);
    for (const [q] of heart) assert.ok(Math.abs(track.temps[q] - 2) < 1e-9, `q${q} : ${track.temps[q]}`);
    // En début de trajet, la température glisse de 20° vers 2° : strictement
    // entre les deux, et décroissante.
    const start = rows.filter(([, p]) => p > 0.01 && p < 1 / 6);
    assert.ok(start.length > 0);
    for (const [q] of start) {
        assert.ok(track.temps[q] < 20 && track.temps[q] > 2, `q${q} : ${track.temps[q]}`);
    }
    const firstQ = start[0][0];
    const lastQ = start.at(-1)[0];
    assert.ok(track.temps[lastQ] < track.temps[firstQ]);
});

test('piste échantillonnée : repli quand une cellule manque', () => {
    const timeline = longLegTimeline();
    const rain = (lon) => (lon >= 4.9 && lon <= 5.6 ? 'rain' : 'clear');
    // L'échantillon du milieu (lon 5.3) n'a pas de relevé : le ciel reste
    // celui de l'autre point de la paire — pas de trou au milieu du trajet.
    const holed = (s) => (Math.abs(s.lon - 5.3) < 0.01 ? null
        : { sky: rain(s.lon), temp: 10, night: false });
    const track = buildWeatherTrack(longLegTimeline(), holed, 1);
    for (const [q, p] of legProgress(timeline)) {
        if (p > 0.3 && p < 0.7) assert.equal(skyAt(track, q), 'rain', `q${q} à ${p}`);
    }
    // Sans relevé aux étapes, les échantillons portent le trajet à eux seuls.
    const onlySamples = (s) => ((s.lon === 6.0 || s.lon === 4.6) ? null
        : { sky: rain(s.lon), temp: 10, night: false });
    const carried = buildWeatherTrack(timeline, onlySamples, 1);
    const rows = legProgress(timeline);
    const middle = rows.find(([, p]) => p >= 0.45 && p <= 0.55);
    assert.equal(skyAt(carried, middle[0]), 'rain');
});

test('piste échantillonnée : le soleil suit la position exacte de la tête', () => {
    const timeline = longLegTimeline();
    const utc = Date.parse('2024-08-14T10:00:00Z') / 1000;
    const resolve = () => ({ sky: 'clear', temp: 20, night: false, utc });
    const track = buildWeatherTrack(timeline, resolve, 1);
    const rows = legProgress(timeline);
    const [q] = rows[Math.floor(rows.length / 2)];
    const head = headAt(timeline, q);
    const expected = sunPosition(utc, head.lat, head.lon).altitude;
    // Exactement la hauteur calculée à la position de la tête…
    assert.ok(Math.abs(track.sun[q].altitude - expected) < 1e-9, `${track.sun[q].altitude} != ${expected}`);
    // … distincte de celle des étapes aux bouts sur ce trajet est-ouest.
    const atA = sunPosition(utc, 45, 6.0).altitude;
    const atB = sunPosition(utc, 45, 4.6).altitude;
    assert.ok(Math.abs(expected - atA) > 0.05 && Math.abs(expected - atB) > 0.05);
});

// --- Résumés positionnels : même source de vérité que la pastille -----------

test('points de passage des trajets : copies d’étapes, échantillons et mémoïsation', () => {
    const timeline = longLegTimeline();
    const waypoints = legWaypoints(timeline);
    const [points] = waypoints;
    const samples = legWeatherSamples(timeline)[0];
    assert.equal(legWaypoints(timeline), waypoints);
    assert.equal(points.length, samples.length + 2);
    assert.equal(points[0].key, 'A');
    assert.equal(points.at(-1).key, 'B');
    assert.equal(points[0].f, 0);
    assert.equal(points.at(-1).f, 1);
    // Les extrémités sont des copies : resolve y retrouve la clé de l'étape,
    // mais une correction de l'objet d'origine ne muterait pas la copie.
    assert.notEqual(points[0], timeline.stops[0]);
    assert.notEqual(points.at(-1), timeline.stops.at(-1));
    // Les échantillons intermédiaires sont les objets mémoïsés de
    // legWeatherSamples, dans l'ordre du trajet.
    assert.equal(points[1], samples[0]);
    assert.equal(points.at(-2), samples.at(-1));
});

test('temps à un quantum : point intermédiaire en trajet, étape hors trajet', () => {
    const timeline = longLegTimeline();
    const resolve = (s) => ({
        sky: s.lon >= 5.25 && s.lon <= 5.35 ? 'rain' : 'clear',
        temp: 20, night: false,
    });
    const [leg] = timeline.legs;
    const middle = Math.floor((leg.startQ + leg.endQ) / 2);
    assert.equal(trackWeatherAt(timeline, resolve, middle).sky, 'rain');
    const stop = timeline.stops[0];
    const visit = Math.floor((stop.q + stop.departQ) / 2);
    assert.equal(trackWeatherAt(timeline, resolve, visit).sky, 'clear');
    assert.equal(trackWeatherAt({ stops: [], days: [], legs: [] }, resolve, 0), null);
});

test('temps à un quantum : la nuit reste lue à l’étape d’arrivée', () => {
    const timeline = longLegTimeline({ secondDay: true });
    const night = timeline.legs.find((leg) => leg.night);
    const resolve = (stop) => ({ sky: stop.key === 'C' ? 'snow' : 'clear', temp: null, night: true });
    const middle = Math.floor((night.startQ + night.endQ) / 2);
    assert.equal(trackWeatherAt(timeline, resolve, middle).sky, 'snow');
});

test('résumé positionnel : une pluie traversée en chemin gagne sa mention', () => {
    const timeline = longLegTimeline();
    // Pluie au seul point du milieu (lon 5,3) : les deux étapes restent au
    // sec, l'ancienne lecture à l'étape atteinte ne voyait jamais cette averse.
    const resolve = (s) => ({
        sky: s.lon >= 5.25 && s.lon <= 5.35 ? 'rain' : 'clear',
        temp: 20, night: false,
    });
    const summary = daySummary(timeline, 0, resolve);
    assert.equal(summary.sky, 'clear');
    assert.equal(summary.wet?.sky, 'rain');
    assert.equal(resolve(timeline.stops[0], DATE, 600).sky, 'clear');
    assert.equal(resolve(timeline.stops.at(-1), DATE, 900).sky, 'clear');
});

test('résumé positionnel : la pluie de chemin compte dans le cumul', () => {
    const timeline = longLegTimeline();
    const resolve = (s, _date, minutes) => {
        const wet = s.lon >= 5.25 && s.lon <= 5.35;
        return {
            sky: wet ? 'rain' : 'clear', temp: 20, night: false,
            precip: wet ? 1.2 : 0,
            precipHour: Math.floor(minutes / 60) * 3600,
        };
    };
    const summary = daySummary(timeline, 0, resolve);
    assert.equal(summary.wet?.sky, 'rain');
    assert.ok(summary.rainMm > 0, `cumul ${summary.rainMm}`);
});

test('résumé positionnel : le temps dominant rejoint celui peint par la pastille', () => {
    // Rythme proportionnel : les durées écran suivent les minutes réelles,
    // ce qui permet une comparaison grossière des dominantes sur la journée.
    const timeline = longLegTimeline({ pace: PACE_PROPORTIONAL });
    const resolve = (s) => ({
        sky: (s.lon === 6.0 || s.lon === 4.6) ? 'clear' : 'rain',
        temp: 20, night: false,
    });
    const summary = daySummary(timeline, 0, resolve);
    assert.equal(summary.sky, 'rain');
    const track = buildWeatherTrack(timeline, resolve, 1);
    const first = timeline.stops[0];
    const last = timeline.stops.at(-1);
    const counts = new Map();
    for (let q = first.q; q <= last.departQ; q++) {
        const sky = skyAt(track, q);
        counts.set(sky, (counts.get(sky) || 0) + 1);
    }
    assert.ok(counts.get('rain') > counts.get('clear'), `pluie ${counts.get('rain')} / sec ${counts.get('clear')}`);
});

test('résumé positionnel : minimum et maximum sont atteints en chemin', () => {
    const timeline = longLegTimeline();
    // Deux plateaux intermédiaires : 2° autour du milieu amont, 30° autour du
    // milieu aval ; les étapes et le premier échantillon restent à 20°.
    const tempOf = (lon) => {
        if (lon <= 5.6 && lon >= 5.25) return 2;
        if (lon < 5.25 && lon >= 4.75) return 30;
        return 20;
    };
    const resolve = (s) => ({ sky: 'clear', temp: tempOf(s.lon), night: false });
    const summary = daySummary(timeline, 0, resolve);
    assert.equal(summary.min, 2);
    assert.equal(summary.max, 30);
    assert.equal(resolve(timeline.stops[0], DATE, 540).temp, 20);
    assert.equal(resolve(timeline.stops.at(-1), DATE, 900).temp, 20);
});

test('résumé positionnel : la fin exacte de journée reste à la dernière étape', () => {
    const timeline = timelineOf();
    // À departQ de C0, la chronologie bascule déjà sur la nuit vers la
    // journée suivante. La borne inclusive du résumé, elle, appartient encore
    // à la visite de C0 : seule cette lecture voit la pluie synthétique.
    const resolve = (stop, _date, minutes) => ({
        sky: stop.key === 'C0' && minutes >= 1020 ? 'rain' : 'clear',
        temp: null, night: false,
    });
    const summary = daySummary(timeline, 0, resolve);
    assert.equal(summary.wet?.sky, 'rain');
});

test('résumé positionnel : repli à l’étape atteinte sans champs quantiques', () => {
    const stops = [
        { key: 'A', arrivalMin: 600, visitMin: 10 },
        { key: 'B', arrivalMin: 660, visitMin: 10 },
    ];
    const timeline = { days: [{ date: DATE, first: 0, last: 1 }], stops };
    const seen = [];
    const resolve = (stop, _date, minutes) => {
        seen.push([stop.key, minutes]);
        return { sky: stop.key === 'B' ? 'rain' : 'clear', temp: null, night: false };
    };
    const summary = daySummary(timeline, 0, resolve);
    assert.equal(summary.sky, 'clear');
    assert.equal(summary.wet?.sky, 'rain');
    // Grille de 600 à 670 par pas de dix minutes ; la progression d'index est
    // l'ancienne : A jusqu'à 650, B à partir de 660.
    assert.deepEqual(seen.map(([, minutes]) => minutes), [600, 610, 620, 630, 640, 650, 660, 670]);
    assert.deepEqual(seen.map(([key]) => key), ['A', 'A', 'A', 'A', 'A', 'A', 'B', 'B']);
});

test('bilan du voyage : la pluie traversée en chemin porte la journée', () => {
    const timeline = longLegTimeline();
    const resolve = (s) => ({
        sky: (s.lon === 6.0 || s.lon === 4.6) ? 'clear' : 'rain',
        temp: 20, night: false,
    });
    const summary = tripSummary(timeline, resolve);
    assert.deepEqual(summary.groups, [{ sky: 'rain', count: 1 }]);
});

// Resolve branché comme dans parcours_weather_ui.mjs : relevé fixe, plus les
// corrections d'étapes et de moments données.
function resolveWithFixes(raw, { fixes = null, stopFixes = null } = {}) {
    return (stop, date, minutes) => fixedWeather(
        typeof raw === 'function' ? raw(stop, date, minutes) : raw,
        fixes, date, minutes, { stop, stopFixes },
    );
}

test('correction d’étape sur la piste : pluie pendant l’arrêt, pas pendant le trajet', () => {
    const timeline = timelineOf();
    const resolve = resolveWithFixes({ sky: 'clear', temp: 20, night: false }, { stopFixes: { A0: { sky: 'rain' } } });
    const track = buildWeatherTrack(timeline, resolve, 1);
    const a0 = timeline.stops.find((s) => s.key === 'A0');
    const b0 = timeline.stops.find((s) => s.key === 'B0');
    // Pendant la visite de l'étape corrigée, il pleut…
    const midVisit = Math.floor((a0.q + a0.departQ) / 2);
    assert.equal(skyAt(track, midVisit), 'rain');
    // …mais pas pendant le trajet qui suit (minutes postérieures au départ,
    // hors fenêtre — la correction ne « fuit » pas)…
    const [leg] = timeline.legs;
    assert.equal(leg.from, timeline.stops.indexOf(a0));
    const midLeg = Math.floor((leg.startQ + leg.endQ) / 2);
    assert.equal(skyAt(track, midLeg), 'clear');
    // …ni à l'étape suivante.
    assert.equal(skyAt(track, Math.floor((b0.q + b0.departQ) / 2)), 'clear');
    // Et la veille de l'arrivée, en toute fin du trajet : toujours sec.
    assert.equal(skyAt(track, leg.endQ), 'clear');
});

test('correction d’étape : effets proportionnés sur résumé, liste et trajets', () => {
    const timeline = timelineOf();
    // Relevé : ciel clair partout, 1° par heure — la visite corrigée de A0
    // (9:00→9:10) ajoute deux échantillons de pluie matinale sur la journée.
    const resolve = resolveWithFixes(
        (_stop, date, minutes) => (date === DATE ? { sky: 'clear', temp: minutes / 60, night: false } : null),
        { stopFixes: { A0: { sky: 'rain', temp: 7 } } },
    );
    // Résumé : la pluie de l'étape paraît, sans retourner le temps dominant.
    const summary = daySummary(timeline, 0, resolve);
    assert.equal(summary.sky, 'clear');
    assert.deepEqual(summary.wet, { sky: 'rain', slot: 'morning' });
    // La température corrigée creuse le minimum de la journée (7° à 9:00 au
    // lieu de 9°).
    assert.equal(summary.min, 7);
    // Icône de la liste : lue à l'arrivée, dans la fenêtre — pluie et 7°.
    assert.deepEqual(stopWeathers(timeline, resolve).get('A0'), { sky: 'rain', temp: 7, night: false });
    // L'étape voisine garde le relevé.
    assert.deepEqual(stopWeathers(timeline, resolve).get('B0'), { sky: 'clear', temp: 13, night: false });
    // Température du premier trajet : départ lu à la borne incluse de la
    // fenêtre (7° corrigé), arrivée à 13° — moyenne 10° au lieu de 11°.
    assert.equal(legTemperatures(timeline, resolve)[0], 10);
});

// --- Bilan météo du voyage (tripSummary) et lever/coucher du soleil ----------

// Chronologie de `n` journées, même gabarit que timelineOf (trois étapes par
// journée, du 14 août au fil des jours).
function tripTimelineOf(n) {
    const stop = (key, minutes, lon) => ({
        key, kind: 'find', lat: 45, lon, arrivalMin: minutes, visitMin: 10, confidence: 'anchored',
    });
    const day = (date, d) => ({
        date, excluded: [],
        stops: [stop(`A${d}`, 540, 6 + d), stop(`B${d}`, 780, 6.05 + d), stop(`C${d}`, 1010, 6.1 + d)],
    });
    const days = Array.from({ length: n }, (_, d) => day(`2024-08-${14 + d}`, d));
    return buildParcoursTimeline({ days }, {});
}

test('bilan du voyage : groupes de familles tous affichés, jours sans relevé exclus', () => {
    const timeline = tripTimelineOf(5);
    // Ciel et température par date : clair × 2 (famille « beau temps »),
    // pluie × 2, neige × 1 — la cinquième journée n'a aucun relevé.
    const skies = {
        '2024-08-14': 'clear', '2024-08-15': 'rain', '2024-08-16': 'clear',
        '2024-08-17': 'rain', '2024-08-18': 'snow',
    };
    // Températures décalées par journée (9→17° plus l'offset) : les bornes
    // du voyage sont le min des mins et le max des maxs, pas ceux d'un jour.
    const offsets = { '2024-08-14': 0, '2024-08-15': 3, '2024-08-16': 0, '2024-08-17': 3, '2024-08-18': -10 };
    const resolve = (_stop, date, minutes) => {
        const sky = skies[date];
        if (!sky) return null;
        return { sky, temp: minutes / 60 + offsets[date], night: false };
    };
    const summary = tripSummary(timeline, resolve);
    // fair et rain à égalité (2 partout) : casse-égalité stable, la famille
    // de la première journée d'abord ; snow (1) reste affichée, sans borne.
    assert.deepEqual(summary.groups, [{ sky: 'fair', count: 2 }, { sky: 'rain', count: 2 }, { sky: 'snow', count: 1 }]);
    // Neige à −10 : 9 − 10 = −1 ; pluie à +3 : 17 + 3 = 20.
    assert.equal(summary.min, -1);
    assert.equal(summary.max, 20);
    // Sans aucune donnée : null.
    assert.equal(tripSummary(timeline, () => null), null);
    assert.equal(tripSummary(null, resolve), null);
});

test('bilan du voyage : total exact sur un voyage composite, sans dispersion des pluies', () => {
    const timeline = tripTimelineOf(7);
    // 2 journées claires, 2 à éclaircies, 1 couverte, 1 de pluie, 1 d'orage :
    // beau temps 4, pluie 2, grisaille 1 — les sept journées sont comptées.
    const skies = {
        '2024-08-14': 'clear', '2024-08-15': 'partly', '2024-08-16': 'overcast',
        '2024-08-17': 'rain', '2024-08-18': 'thunder', '2024-08-19': 'clear',
        '2024-08-20': 'partly',
    };
    const resolve = (_stop, date) => ({ sky: skies[date], temp: 20, night: false });
    const summary = tripSummary(timeline, resolve);
    assert.deepEqual(summary.groups, [
        { sky: 'fair', count: 4 },
        { sky: 'rain', count: 2 },
        { sky: 'gray', count: 1 },
    ]);
    assert.equal(summary.groups.reduce((total, { count }) => total + count, 0), 7);
    assert.equal(summary.groups.some(({ sky }) => ['drizzle', 'heavy_rain', 'thunder'].includes(sky)), false);
});

test('bilan du voyage : casse-égalité stable par première famille rencontrée', () => {
    const timeline = tripTimelineOf(4);
    const makeResolve = (first, second) => {
        const skies = {
            '2024-08-14': first, '2024-08-15': second,
            '2024-08-16': first, '2024-08-17': second,
        };
        return (_stop, date) => ({ sky: skies[date], temp: 20, night: false });
    };
    // Grisaille puis pluie : gray a été rencontrée d'abord ; en inversant la
    // première journée, rain passe devant — aucun ordre fixe de famille.
    assert.deepEqual(tripSummary(timeline, makeResolve('overcast', 'rain')).groups,
        [{ sky: 'gray', count: 2 }, { sky: 'rain', count: 2 }]);
    assert.deepEqual(tripSummary(timeline, makeResolve('rain', 'fog')).groups,
        [{ sky: 'rain', count: 2 }, { sky: 'gray', count: 2 }]);
});

test('bilan du voyage : dominant devant, températures des journées qui en ont', () => {
    const timeline = tripTimelineOf(3);
    const resolve = (_stop, date, minutes) => {
        if (date === '2024-08-15') return null;   // journée sans relevé : exclue
        if (date === '2024-08-16') return { sky: null, temp: null, night: false };  // rien d'exploitable
        return { sky: 'fog', temp: minutes / 60, night: false };
    };
    const summary = tripSummary(timeline, resolve);
    assert.deepEqual(summary.groups, [{ sky: 'gray', count: 1 }]);
    // La journée 15 n'entre ni dans les comptes ni dans les bornes ; la 16
    // n'a ni ciel ni température — seule la 14 fait les deux.
    const one = daySummary(timeline, 0, resolve);
    assert.equal(summary.min, one.min);
    assert.equal(summary.max, one.max);
    // Températures sans ciel : groups vide mais bornes présentes.
    const tempsOnly = tripSummary(timeline, (_s, date, minutes) => (
        date === '2024-08-14' ? { sky: null, temp: minutes / 60, night: false } : null));
    assert.deepEqual(tempsOnly.groups, []);
    assert.ok(Number.isFinite(tempsOnly.min) && Number.isFinite(tempsOnly.max));
});

test('bilan du voyage formaté : jointure, singulier et pluriel des familles, Fahrenheit', () => {
    // Singulier : « 1 jour de … », pluriel : « n jours de … ».
    assert.equal(skyDaysText('fair', 1), '1 jour de beau temps');
    assert.equal(skyDaysText('fair', 4), '4 jours de beau temps');
    assert.equal(skyDaysText('gray', 1), '1 jour de grisaille');
    assert.equal(skyDaysText('gray', 3), '3 jours de grisaille');
    assert.equal(skyDaysText('rain', 1), '1 jour de pluie');
    assert.equal(skyDaysText('rain', 2), '2 jours de pluie');
    assert.equal(skyDaysText('snow', 2), '2 jours de neige');
    assert.equal(skyDaysText('inconnu', 2), '');
    // Les ciels exacts ne sont plus des clés de bilan.
    assert.equal(skyDaysText('clear', 2), '');
    assert.equal(skyDaysText('thunder', 2), '');
    // La forme du carton de fin : groupes joints par « · », puis les températures.
    const text = tripTextOf({ groups: [{ sky: 'fair', count: 4 }, { sky: 'rain', count: 1 }], min: -2, max: 18 }, 'c');
    assert.equal(text, '4 jours de beau temps · 1 jour de pluie · −2 → 18°');
    // Fahrenheit : les températures seules sont converties.
    const textF = tripTextOf({ groups: [{ sky: 'fair', count: 4 }, { sky: 'rain', count: 1 }], min: -2, max: 18 }, 'f');
    assert.equal(textF, '4 jours de beau temps · 1 jour de pluie · 28 → 64°');
    // Températures sans ciel, ciel sans températures, rien du tout.
    assert.equal(tripTextOf({ groups: [], min: 3, max: 3 }, 'c'), '3°');
    assert.equal(tripTextOf({ groups: [{ sky: 'snow', count: 2 }], min: null, max: null }, 'c'), '2 jours de neige');
    assert.equal(tripTextOf(null, 'c'), '');
    assert.equal(tripTextOf({ groups: [], min: null, max: null }, 'c'), '');
});

test('heure murale du relevé : vrai fuseau à la date, repli sur le décalage', () => {
    // 14 août 2024, Europe/Paris en heure d'été (UTC+2) : 4:30 UTC est 6:30
    // murales, 18:50 UTC est 20:50.
    const c = cell();
    assert.equal(wallMinutes(c, c.sunrise), 6 * 60 + 30);
    assert.equal(wallMinutes(c, c.sunset), 20 * 60 + 50);
    // Arrondi à la minute la plus proche.
    assert.equal(wallMinutes(c, c.sunrise + 29), 6 * 60 + 30);
    assert.equal(wallMinutes(c, c.sunrise + 31), 6 * 60 + 31);
    // En hiver, même fuseau, même heure UTC : une heure murale de moins.
    const winter = cell({ timezone: 'Europe/Paris' });
    assert.equal(wallMinutes(winter, Date.UTC(2024, 0, 15, 4, 30) / 1000), 5 * 60 + 30);
    // Fuseau inconnu du navigateur : repli sur le décalage de la demande.
    const unknown = cell({ timezone: 'Lune/Mer', offset: 3600 });
    assert.equal(wallMinutes(unknown, unknown.sunrise), 5 * 60 + 30);
    // Ni fuseau ni décalage, ou instant illisible : null.
    assert.equal(wallMinutes(cell({ timezone: '', offset: null }), c.sunrise), null);
    assert.equal(wallMinutes(c, NaN), null);
    assert.equal(wallMinutes(null, c.sunrise), null);
});

test('tronçons de température du trait : granularité bornée, milieu spatial, données partielles', () => {
    assert.equal(temperatureTrailSegmentCount(0), 1);
    assert.equal(temperatureTrailSegmentCount(4.9), 1);
    assert.equal(temperatureTrailSegmentCount(5), 1);
    assert.equal(temperatureTrailSegmentCount(5.1), 2);
    assert.equal(temperatureTrailSegmentCount(120), 24);
    assert.equal(temperatureTrailSegmentCount(121), 24);
    assert.equal(temperatureTrailSegmentCount(1000), 24);

    const leg = longLegTimeline().legs[0];
    // 100 km : 20 tronçons de 5 km. La lecture est demandée au quantum où la
    // tête atteint le milieu spatial du tronçon — inverse de l'adoucissement,
    // pas une interpolation linéaire du temps.
    const seen = [];
    const halfQ = legQuantumAtProgress(leg, 0.5);
    const tones = temperatureTrailSegmentTones(leg, (q) => {
        seen.push(q);
        return q < halfQ ? 12.4 : null;
    });
    assert.equal(tones.length, 20);
    assert.deepEqual(tones, Array(10).fill(12).concat(Array(10).fill(null)));
    assert.equal(seen.length, 20);
    for (let i = 0; i < seen.length; i++) {
        const expected = legQuantumAtProgress(leg, (i + 0.5) / seen.length);
        assert.ok(Math.abs(seen[i] - expected) < 1e-9, `segment ${i}`);
    }
    assert.ok(seen[0] > leg.startQ, 'le premier milieu est après le départ');
    assert.ok(seen.at(-1) < leg.endQ, 'le dernier milieu est avant l’arrivée');

    // Aucune donnée : tous les tronçons gardent la tonalité nulle (couleur par
    // défaut). La nuit n'est pas découpée du tout : comportement inchangé.
    assert.deepEqual(temperatureTrailSegmentTones(leg, () => null), Array(20).fill(null));
    assert.equal(temperatureTrailSegmentTones({ ...leg, night: true }, () => 20), null);
    // Les vols restent découpés : seuls leurs échantillons intermédiaires
    // sont exclus de la demande, pas la variation de la piste entre leurs bouts.
    assert.equal(temperatureTrailSegmentTones({ ...leg, mode: 'plane' }, () => 20).length, 20);
});
