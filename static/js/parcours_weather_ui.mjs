// Météo d'un parcours (docs/parcours.md, « Météo ») : section « Météo » de
// l'onglet Données, demandes au serveur et textes affichés.
//
// La météo s'active parcours par parcours : c'est l'accord d'envoyer des
// positions arrondies et des dates au service. Activée, elle se complète
// seule quand le parcours change (étape ajoutée, journée déplacée) ; un échec
// suspend les demandes jusqu'à « Réessayer ». Rien ici ne touche à la
// chronologie : la pastille et les textes sont relus à l'image suivante.
import { showConfirmation, showToast, t } from './notifications.js';
import { formatDay, pageLocale } from './parcours_labels.mjs';
import { AMBIENCE_STRENGTH, ambienceAt, lightAt, lightClockAt, showcaseQ } from './parcours_ambience.mjs';
import { isDerivedStop, minutesToTime } from './parcours_reconstruct.mjs';
import {
    badgeAt, buildWeatherTrack, daySlots, daySummary, dayTimeEstimated, fixedWeather, fromDisplayUnit,
    legTemperatures, legWeatherSamples, normalizeTemperatureUnit, normalizeWeatherAppearance, normalizeWeatherSettings,
    SKIES, stopWeathers, temperatureAt, temperatureCurve, temperatureInputRange, temperatureRangeText, toDisplayUnit,
    tripSummary, umbrellaAt, wallMinutes, weatherAt, WEATHER_APPEARANCE_DEFAULTS, withFix, withStopFix, zoneOffsetMinutes,
} from './parcours_weather.mjs';
import { saveSettingsPatch, TEMPERATURE_UNIT_EVENT } from './settings_api.mjs';

const el = (id) => document.getElementById(id);
const CELLS_PER_REQUEST = 25;   // une requête du serveur au service
const POINTS_PER_REQUEST = 400;
const BADGE_MIN_S = 1;          // un temps plus bref à l'écran est absorbé
const BADGE_FADE_S = 0.35;
const AMBIENCE_FADE_S = 0.9;
const UMBRELLA_FADE_S = 0.4;
export const WEATHER_CREDIT_URL = 'https://open-meteo.com/';

// Unité demandée par la préférence globale, relue à chaque affichage. Toute
// valeur absente ou inconnue retombe sur Celsius, comme la coercition serveur.
export function currentTemperatureUnit() {
    return normalizeTemperatureUnit((typeof window !== 'undefined' ? window.userSettings : null)?.temperature_unit);
}

export function skyLabel(sky, night = false) {
    switch (sky) {
        case 'clear': return night ? t('Nuit claire') : t('Ensoleillé');
        case 'partly': return t('Éclaircies');
        case 'overcast': return t('Couvert');
        case 'fog': return t('Brouillard');
        case 'drizzle': return t('Bruine');
        case 'rain': return t('Pluie');
        case 'heavy_rain': return t('Forte pluie');
        case 'snow': return t('Neige');
        case 'thunder': return t('Orage');
        default: return '';
    }
}

// Précipitation citée après le temps dominant (« Éclaircies · 24° · pluie le
// soir ») : phrases entières, l'ordre des mots change d'une langue à l'autre.
function wetText({ sky, slot }) {
    const texts = {
        drizzle: [t('bruine le matin'), t('bruine l’après-midi'), t('bruine le soir'), t('bruine par moments')],
        rain: [t('pluie le matin'), t('pluie l’après-midi'), t('pluie le soir'), t('pluie par moments')],
        heavy_rain: [t('forte pluie le matin'), t('forte pluie l’après-midi'), t('forte pluie le soir'), t('forte pluie par moments')],
        snow: [t('neige le matin'), t('neige l’après-midi'), t('neige le soir'), t('neige par moments')],
        thunder: [t('orage le matin'), t('orage l’après-midi'), t('orage le soir'), t('orage par moments')],
    }[sky];
    const index = ['morning', 'afternoon', 'evening'].indexOf(slot);
    return texts ? texts[index < 0 ? 3 : index] : '';
}

// Cumul de pluie : dixième utile seulement, avec la virgule de la langue de
// la page (comme les kilomètres de parcours_labels.mjs).
function rainText(rainMm) {
    const mm = rainMm.toLocaleString(pageLocale(), { maximumFractionDigits: 1 });
    return t('${mm} mm', { mm });
}

// Vent retenu dans le résumé à partir de 30 km/h, arrondi à 5 près : les
// variations du modèle au quart d'heure n'ont pas de sens pour le lecteur.
function windText(windMax) {
    const speed = Math.round(windMax / 5) * 5;
    return t('vent ${speed} km/h', { speed });
}

// Volume du cache serveur : mêmes unités francisées que les vidéos (« Ko »,
// « Mo », « Go »), décimales selon la langue de la page. Les relevés météo
// sont petits : sous le mégaoctet, « 0,0 Mo » serait moins lisible que « Ko ».
function cacheSizeText(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    const locale = pageLocale();
    if (bytes >= 1024 ** 3) {
        const n = (bytes / (1024 ** 3)).toLocaleString(locale, { maximumFractionDigits: 2 });
        return t('${n} Go', { n });
    }
    if (bytes >= 1024 ** 2) {
        const megabytes = bytes / (1024 ** 2);
        const n = megabytes.toLocaleString(locale, { maximumFractionDigits: megabytes < 10 ? 1 : 0 });
        return t('${n} Mo', { n });
    }
    const n = Math.max(1, Math.round(bytes / 1024)).toLocaleString(locale);
    return t('${n} Ko', { n });
}

// « Éclaircies · 14 → 24° · pluie le soir · 4 mm · vent 30 km/h » ; en
// Fahrenheit, les températures seules sont converties (« · 57 → 75° »).
export function summaryText(summary, unit = 'c') {
    if (!summary) return '';
    const parts = [];
    if (summary.sky) parts.push(skyLabel(summary.sky));
    const temperatures = temperatureRangeText(summary.min, summary.max, unit);
    if (temperatures) parts.push(temperatures);
    if (summary.wet) parts.push(wetText(summary.wet));
    if (Number.isFinite(summary.rainMm) && summary.rainMm >= 0.5) parts.push(rainText(summary.rainMm));
    if (Number.isFinite(summary.windMax) && summary.windMax >= 30) parts.push(windText(summary.windMax));
    return parts.join(' · ');
}

// Compte de journées d'un ciel, pour le bilan du voyage : phrases entières
// par ciel — l'élision (« d'éclaircies », « d'orage ») interdit la simple
// interpolation du nom — déclinées au singulier et au pluriel (deux msgids
// choisis en code, comme stopsCountText ; pas de machinerie de pluriel).
export function skyDaysText(sky, count) {
    const plural = count > 1;
    const n = count;
    switch (sky) {
        case 'clear': return plural ? t('${n} jours de soleil', { n }) : t('1 jour de soleil');
        case 'partly': return plural ? t('${n} jours d’éclaircies', { n }) : t('1 jour d’éclaircies');
        case 'overcast': return plural ? t('${n} jours de nuages', { n }) : t('1 jour de nuages');
        case 'fog': return plural ? t('${n} jours de brouillard', { n }) : t('1 jour de brouillard');
        case 'drizzle': return plural ? t('${n} jours de bruine', { n }) : t('1 jour de bruine');
        case 'rain': return plural ? t('${n} jours de pluie', { n }) : t('1 jour de pluie');
        case 'heavy_rain': return plural ? t('${n} jours de fortes pluies', { n }) : t('1 jour de fortes pluies');
        case 'snow': return plural ? t('${n} jours de neige', { n }) : t('1 jour de neige');
        case 'thunder': return plural ? t('${n} jours d’orage', { n }) : t('1 jour d’orage');
        default: return '';
    }
}

// « 4 jours de soleil · 1 jour de pluie · −2 → 18° » : groupes joints par
// « · », températures dans l'unité demandée. '' sans aucune donnée.
export function tripTextOf(summary, unit = 'c') {
    if (!summary) return '';
    const parts = summary.groups.map(({ sky, count }) => skyDaysText(sky, count)).filter((text) => text !== '');
    const temperatures = temperatureRangeText(summary.min, summary.max, unit);
    if (temperatures) parts.push(temperatures);
    return parts.join(' · ');
}

function slotLabel(slot) {
    if (slot === 'morning') return t('Matin');
    return slot === 'afternoon' ? t('Après-midi') : t('Soir');
}

// Décalage en forme courte pour l'avertissement de fuseau : « UTC+10 »,
// « UTC+5:30 », « UTC−8 » — vrai signe moins typographique, comme les
// températures négatives.
function utcShort(minutes) {
    const sign = minutes < 0 ? '−' : '+';
    const abs = Math.abs(minutes);
    const rest = abs % 60;
    return `UTC${sign}${Math.floor(abs / 60)}${rest ? `:${String(rest).padStart(2, '0')}` : ''}`;
}

// Texte de l'avertissement de fuseau, sur la première journée décalée.
// Phrases entières selon le nombre de journées : l'ordre des mots change
// d'une langue à l'autre.
function mismatchText(days) {
    const first = days[0];
    const vars = {
        day: formatDay(first.date, { day: 'numeric', month: 'short', year: 'numeric' }),
        place: utcShort(first.placeMinutes),
        parcours: utcShort(first.parcoursMinutes),
    };
    if (days.length === 1) {
        return t('Heures à vérifier : le ${day}, le lieu est à ${place} mais le parcours à ${parcours} — la météo et la lumière sont lues à des heures décalées.', vars);
    }
    if (days.length === 2) {
        return t('Heures à vérifier : le ${day}, le lieu est à ${place} mais le parcours à ${parcours} — la météo et la lumière sont lues à des heures décalées (et 1 autre journée).', vars);
    }
    return t('Heures à vérifier : le ${day}, le lieu est à ${place} mais le parcours à ${parcours} — la météo et la lumière sont lues à des heures décalées (et ${n} autres journées).', { ...vars, n: days.length - 1 });
}

// deps : { getState, fetchJson, changed, syncAttribution, playFrom, revealTracks }
// getState() → { selectedId, timeline, inputs, listing, msPerDay, utcOffset } ;
// changed() : météo reçue, corrigée ou coupée — listes, cartons et carte à
// redessiner ; playFrom(q) : lire à partir d'un quantum ; revealTracks() :
// ouvrir la carte « Traces GPS » (réglage « Heure locale des traces »).
export function createParcoursWeather(deps) {
    const S = () => deps.getState();
    let settings = normalizeWeatherSettings(null);
    let contextId = null;
    // « lat,lon|date » → { cell, altitude } ; null : date sans météo possible.
    // Gardé d'un parcours à l'autre : les clés portent le lieu et la date —
    // sauf après un vidage explicite du cache serveur (ci-dessous).
    const known = new Map();
    // Après un vidage du cache serveur : les relevés du parcours ouvert
    // restent disponibles, mais ne doivent pas court-circuiter le cache vide
    // au changement de parcours — la mémoire est alors invalidée une fois.
    let dropKnownOnContextChange = false;
    let request = { state: 'idle', message: '', done: 0, total: 0 };
    let seq = 0;
    let loading = 0;               // seq de la demande en vol, 0 sinon
    let revision = 0;
    let saving = Promise.resolve();
    let trackMemo = { timeline: null, revision: -1, ms: 0, track: null };
    let summaryMemo = { timeline: null, revision: -1, days: new Map() };
    let mismatchMemo = { timeline: null, revision: -1, utcOffset: null, value: null };
    let listSignature = '';
    // Dernier état réellement affiché : le changement de préférence est
    // signalé avant puis après enregistrement ; ne redessiner que si l'unité
    // relue a vraiment changé.
    let displayedTemperatureUnit = currentTemperatureUnit();
    // Lectures par étape, par trajet et courbe : refaites avec la chronologie
    // ou la météo.
    let readMemo = { timeline: null, revision: -1, ms: 0 };
    const openDays = new Set();
    let cacheStats = null;       // relevé du cache serveur (tous parcours)

    // Contenu du cache serveur : relevé au premier branchement puis après
    // chaque demande de relevés (les résultats partiels d'un échec sont
    // gardés eux aussi).
    async function loadCacheStats() {
        try {
            cacheStats = await deps.fetchJson('/api/parcours/weather/cache');
        } catch (error) {
            console.warn('[PARCOURS] Relevé du cache météo indisponible :', error);
            cacheStats = null;
        }
        render();
    }

    const pointKey = (stop, date) => `${stop.lat.toFixed(4)},${stop.lon.toFixed(4)}|${date}`;

    // Temps retenu à une étape : relevé et corrections (de l'étape pendant
    // sa visite, du moment sinon).
    function resolve(stop, date, minutes) {
        if (!settings.enabled) return null;
        const entry = known.get(pointKey(stop, date));
        const raw = entry ? weatherAt(entry.cell, date, minutes, entry.altitude) : null;
        return fixedWeather(raw, settings.fixes, date, minutes, { stop, stopFixes: settings.stop_fixes });
    }

    // Réglages du parcours ouvert (ligne de la liste), null sans parcours.
    function setContext(item) {
        const id = item?.id ?? null;
        if (id !== contextId) {
            if (dropKnownOnContextChange) {
                known.clear();
                dropKnownOnContextChange = false;
            }
            contextId = id;
            seq++;
            loading = 0;
            request = { state: 'idle', message: '', done: 0, total: 0 };
            openDays.clear();
        }
        settings = normalizeWeatherSettings(item?.weather);
        revision++;
        render();
    }

    function missingPoints() {
        const { timeline } = S();
        const points = new Map();
        for (const stop of timeline?.stops || []) {
            const date = timeline.days[stop.day]?.date;
            if (!date || !Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) continue;
            const key = pointKey(stop, date);
            if (!known.has(key)) points.set(key, { key, lat: stop.lat, lon: stop.lon, date });
        }
        // Points de lecture le long des longs trajets (LEG_SAMPLE_KM de
        // parcours_weather.mjs) : mêmes clés, même pipeline de lots — le
        // serveur arrondit en cellules et déduplique son cache, un
        // échantillon proche d'une étape ne coûte rien.
        for (const samples of legWeatherSamples(timeline)) {
            if (!samples) continue;
            for (const sample of samples) {
                if (!Number.isFinite(sample.lat) || !Number.isFinite(sample.lon)) continue;
                const key = pointKey(sample, sample.date);
                if (!known.has(key)) points.set(key, { key, lat: sample.lat, lon: sample.lon, date: sample.date });
            }
        }
        return [...points.values()];
    }

    // Lots d'une requête du serveur au service chacun : la progression
    // avance, et un échec garde ce qui précède.
    function batchesOf(points) {
        const cells = new Map();
        for (const point of points) {
            const cell = `${point.lat.toFixed(1)},${point.lon.toFixed(1)}|${point.date}`;
            if (!cells.has(cell)) cells.set(cell, []);
            cells.get(cell).push(point);
        }
        const batches = [];
        let batch = [];
        let count = 0;
        for (const group of cells.values()) {
            for (let i = 0; i < group.length; i += POINTS_PER_REQUEST) {
                const part = group.slice(i, i + POINTS_PER_REQUEST);
                if (batch.length && (count >= CELLS_PER_REQUEST || batch.length + part.length > POINTS_PER_REQUEST)) {
                    batches.push(batch);
                    batch = [];
                    count = 0;
                }
                batch.push(...part);
                count++;
            }
        }
        if (batch.length) batches.push(batch);
        return batches;
    }

    // Demande ce qui manque au parcours ouvert. Sans effet si la météo est
    // désactivée, déjà en cours, ou suspendue par un échec.
    async function ensure() {
        const id = S().selectedId;
        if (!settings.enabled || id == null || loading || request.state === 'error') {
            render();
            return;
        }
        const batches = batchesOf(missingPoints());
        if (!batches.length) {
            request = { state: 'ready', message: '', done: 0, total: 0 };
            render();
            return;
        }
        const own = ++seq;
        loading = own;
        const total = batches.reduce((n, batch) => n + batch.length, 0);
        let done = 0;
        request = { state: 'loading', message: '', done, total };
        render();
        let failure = null;
        let failureCode = null;
        // L'accord doit être enregistré : le serveur le vérifie.
        await saving;
        for (const batch of batches) {
            if (own !== seq) return;
            let body;
            try {
                body = await deps.fetchJson(`/api/parcours/${id}/weather`, {
                    method: 'POST',
                    body: JSON.stringify({ points: batch.map(({ lat, lon, date }) => ({ lat, lon, date })) }),
                    timeoutMs: 120_000,
                });
            } catch (error) {
                failure = error.message;
                failureCode = error.code || null;
            }
            if (own !== seq) return;
            batch.forEach((point, i) => {
                const cell = body?.cells?.[body.keys?.[i]];
                if (cell) known.set(point.key, { cell, altitude: body.altitudes?.[i] ?? null });
                else if (body && !body.error) known.set(point.key, null);
            });
            if (body?.error) {
                failure = body.message || '';
                failureCode = body.error;
            }
            if (failure !== null) break;
            done += batch.length;
            request = { state: 'loading', message: '', done, total };
            render();
        }
        loading = 0;
        request = failure === null ? { state: 'ready', message: '', done, total }
            : { state: 'error', message: failure, code: failureCode, done, total };
        revision++;
        render();
        loadCacheStats();
        deps.changed();
        // Étapes déplacées pendant l'attente.
        if (failure === null && missingPoints().length) ensure();
    }

    // L'API expose un objet nettoyé même quand la colonne weather est NULL :
    // « encore vierge » signifie donc l'objet tout à défaut. Tout écart —
    // apparence choisie ou correction — est une personnalisation à préserver.
    function hasNoStoredWeather(item) {
        if (!item) return false;
        const stored = normalizeWeatherSettings(item.weather);
        const appearance = normalizeWeatherAppearance(stored);
        return stored.enabled === false
            && appearance.badge === WEATHER_APPEARANCE_DEFAULTS.badge
            && appearance.ambience === WEATHER_APPEARANCE_DEFAULTS.ambience
            && appearance.light === WEATHER_APPEARANCE_DEFAULTS.light
            && appearance.umbrella === WEATHER_APPEARANCE_DEFAULTS.umbrella
            && Object.keys(stored.fixes).length === 0
            && Object.keys(stored.stop_fixes).length === 0;
    }

    function appearancePreference() {
        return normalizeWeatherAppearance((typeof window !== 'undefined' ? window.userSettings : null)?.weather_appearance);
    }

    // Le choix d'apparence d'un parcours devient le défaut proposé aux
    // parcours encore vierges. Écriture en retrait, sans blocage ni retour
    // utilisateur : le réglage du parcours est déjà enregistré par save().
    function rememberAppearance() {
        const next = normalizeWeatherAppearance(settings);
        if (typeof window === 'undefined') return;
        window.userSettings = { ...(window.userSettings || {}), weather_appearance: next };
        void saveSettingsPatch({ weather_appearance: next })
            .then((ok) => {
                if (!ok) console.warn('[PARCOURS] Apparence météo globale non enregistrée.');
            })
            .catch((error) => {
                console.warn('[PARCOURS] Apparence météo globale non enregistrée :', error);
            });
    }

    // Écritures à la suite : deux corrections rapprochées ne se croisent pas.
    function save(next) {
        const id = contextId;
        const previous = settings;
        settings = normalizeWeatherSettings(next);
        revision++;
        const sent = settings;
        saving = saving.then(async () => {
            try {
                const body = await deps.fetchJson(`/api/parcours/${id}`, {
                    method: 'PATCH', body: JSON.stringify({ weather: sent }),
                });
                const item = S().listing.find((entry) => entry.id === id);
                if (item) item.weather = body?.parcours?.weather || sent;
            } catch (error) {
                console.warn('[PARCOURS] Réglages météo non enregistrés :', error);
                if (error.code !== 'not-found') {
                    showToast(t('Les réglages de météo n’ont pas pu être enregistrés.'), 'error', t('Parcours'));
                }
                if (contextId === id && settings === sent) {
                    settings = previous;
                    revision++;
                    render();
                    deps.changed();
                }
            }
        });
        render();
        deps.changed();
        return saving;
    }

    function track() {
        const { timeline, msPerDay } = S();
        const ms = Number(msPerDay) > 0 ? Number(msPerDay) : 100;
        if (trackMemo.timeline !== timeline || trackMemo.revision !== revision || trackMemo.ms !== ms) {
            trackMemo = {
                timeline, revision, ms,
                track: timeline ? buildWeatherTrack(timeline, resolve, (BADGE_MIN_S * 1000) / ms) : null,
            };
        }
        return trackMemo.track;
    }

    // Pastille à `qf`, null quand rien n'est à montrer.
    function badge(qf, { still = false } = {}) {
        if (!settings.enabled || settings.badge === 'none') return null;
        const ms = Number(S().msPerDay) > 0 ? Number(S().msPerDay) : 100;
        return badgeAt(track(), qf, still ? 0 : (BADGE_FADE_S * 1000) / ms);
    }

    // Valeur gardée tant que ni la chronologie, ni la météo, ni le rythme ne
    // changent.
    function memoized(name, make) {
        const { timeline } = S();
        const ms = quantumMs();
        if (readMemo.timeline !== timeline || readMemo.revision !== revision || readMemo.ms !== ms) {
            readMemo = { timeline, revision, ms };
        }
        if (!(name in readMemo)) readMemo[name] = make(timeline);
        return readMemo[name];
    }

    // Temps à l'arrivée d'une étape ({ sky, temp, night }), null sans relevé.
    function stopWeather(key) {
        if (!settings.enabled) return null;
        return memoized('stops', (timeline) => stopWeathers(timeline, resolve)).get(key) ?? null;
    }

    // Température d'un trajet, par rang ou par clé « départ>arrivée ».
    function legTemp(leg) {
        if (!settings.enabled) return null;
        const temps = memoized('legs', (timeline) => legTemperatures(timeline, resolve));
        if (typeof leg === 'number') return temps[leg] ?? null;
        const ranks = memoized('ranks', (timeline) => new Map((timeline?.legs || [])
            .map((l, i) => [`${timeline.stops[l.from].key}>${timeline.stops[l.to].key}`, i])));
        return temps[ranks.get(leg)] ?? null;
    }

    // Température au degré à `qf`, celle de la pastille ; null sans relevé.
    function tempAt(qf) {
        return settings.enabled ? badgeAt(track(), qf, 0)?.temp ?? null : null;
    }

    // Courbe du panneau Stats : { curve, revision, status } — status :
    // 'off', 'loading', 'error', 'empty' (rien à relever) ou 'ready'.
    function temperatures() {
        const { timeline } = S();
        if (!timeline) return null;
        if (!settings.enabled) return { curve: null, revision, status: 'off' };
        const curve = memoized('curve', () => temperatureCurve(timeline, track()));
        const status = curve.max !== null ? 'ready'
            : request.state === 'error' ? 'error' : (missingPoints().length ? 'loading' : 'empty');
        return { curve, revision, status };
    }

    // Parapluie à `qf` : { open, wind }, null fermé.
    function umbrella(qf, { still = false } = {}) {
        if (!settings.enabled || !settings.umbrella) return null;
        const open = umbrellaAt(track(), S().timeline, qf, still ? 0 : (UMBRELLA_FADE_S * 1000) / quantumMs());
        return open > 0 ? { open, wind: badgeRun(qf)?.wind || 0 } : null;
    }

    function badgeRun(qf) {
        const { runs } = track();
        return runs.findLast((run) => run.fromQ <= qf) || null;
    }

    const quantumMs = () => (Number(S().msPerDay) > 0 ? Number(S().msPerDay) : 100);

    // Ambiance à peindre à `qf` : { layers, light, strength }, null quand il
    // n'y a rien.
    function scene(qf) {
        if (!settings.enabled) return null;
        const strength = AMBIENCE_STRENGTH[settings.ambience];
        const fadeQ = (AMBIENCE_FADE_S * 1000) / quantumMs();
        const layers = strength > 0 ? ambienceAt(track(), qf, fadeQ) : [];
        const light = settings.light ? lightAt(track(), qf, fadeQ) : null;
        return layers.length || light ? { layers, light, strength } : null;
    }

    function showcase() {
        const { timeline } = S();
        if (!settings.enabled || !timeline) return null;
        return showcaseQ(track(), {
            ambience: settings.ambience !== 'none', light: settings.light, fromQ: timeline.openCardQ || 0,
        });
    }

    // Mémo des résumés (journées, voyage, soleils) : refait avec la
    // chronologie, la météo ou l'unité.
    function summaries(unit) {
        const { timeline } = S();
        if (summaryMemo.timeline !== timeline || summaryMemo.revision !== revision || summaryMemo.unit !== unit) {
            summaryMemo = { timeline, revision, unit, days: new Map(), suns: new Map() };
        }
        return summaryMemo;
    }

    // Résumé d'une journée de la chronologie, '' sans météo.
    function dayText(dayIndex) {
        const { timeline } = S();
        if (!settings.enabled || !timeline?.days?.[dayIndex]) return '';
        const memo = summaries(currentTemperatureUnit());
        if (!memo.days.has(dayIndex)) {
            memo.days.set(dayIndex, summaryText(daySummary(timeline, dayIndex, resolve), memo.unit));
        }
        return memo.days.get(dayIndex);
    }

    // Bilan météo du voyage (carton de fin) : « 4 jours de soleil · 1 jour
    // de pluie · −2 → 18° », '' sans météo ou sans aucune donnée.
    function tripText() {
        const { timeline } = S();
        if (!settings.enabled || !timeline?.days?.length) return '';
        const memo = summaries(currentTemperatureUnit());
        if (!('trip' in memo)) {
            memo.trip = tripTextOf(tripSummary(timeline, resolve), memo.unit);
        }
        return memo.trip;
    }

    // Lever et coucher du soleil de la journée (« ↑ 06:12 · ↓ 21:24 »), lus
    // sur la cellule de la première étape non dérivée qui a un relevé — même
    // choix qu'offsetMismatch : une journée traversant plusieurs fuseaux
    // n'est vue que par elle. Les heures sont murales, dans le vrai fuseau
    // du lieu à cette date (wallMinutes). '' sans météo, sans relevé ou sans
    // heures connues. Les flèches ne sont pas dans tous les sous-ensembles
    // de polices des cartons : comme le « ♥ » et le « ✓ » des fiches, le
    // canevas les prend dans la police de repli du système (elles y sont
    // partout) — voir docs/parcours.md, « Cartons ».
    function daySunText(dayIndex) {
        const { timeline } = S();
        if (!settings.enabled || !timeline?.days?.[dayIndex]) return '';
        const memo = summaries(currentTemperatureUnit());
        if (!memo.suns.has(dayIndex)) {
            memo.suns.set(dayIndex, sunTextOf(timeline, dayIndex));
        }
        return memo.suns.get(dayIndex);
    }

    function sunTextOf(timeline, dayIndex) {
        const day = timeline.days[dayIndex];
        if (!Number.isFinite(day.first) || !Number.isFinite(day.last)) return '';
        let cell = null;
        for (let i = Math.max(0, day.first); i <= day.last && i < (timeline.stops || []).length; i++) {
            const stop = timeline.stops[i];
            if (!stop || isDerivedStop(stop) || !Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) continue;
            const entry = known.get(pointKey(stop, day.date));
            if (entry?.cell) { cell = entry.cell; break; }
        }
        if (!cell || !Number.isFinite(cell.sunrise) || !(cell.sunset > cell.sunrise)) return '';
        const rise = wallMinutes(cell, cell.sunrise);
        const set = wallMinutes(cell, cell.sunset);
        if (!Number.isFinite(rise) || !Number.isFinite(set)) return '';
        return t('↑ ${rise} · ↓ ${set}', { rise: minutesToTime(rise), set: minutesToTime(set) });
    }

    function dayTextOf(date) {
        const index = (S().timeline?.days || []).findIndex((day) => day.date === date);
        return index < 0 ? '' : dayText(index);
    }

    // Un relevé du service est-il affiché ? (crédit exigé par sa licence)
    function credited() {
        const { timeline } = S();
        return settings.enabled && (timeline?.stops || [])
            .some((stop) => known.get(pointKey(stop, timeline.days[stop.day]?.date)));
    }

    // Journées dont le décalage résolu du parcours n'est pas celui du lieu :
    // les heures des étapes sont reconstituées dans ce décalage (réglage
    // manuel, photos, traces, fuseau de l'ordinateur — parcours_tracks.mjs)
    // alors que le relevé porte le vrai fuseau du lieu : lues ensemble,
    // météo et lumière tombent à des heures décalées (en voyage à l'étranger
    // avec seulement des traces, le repli sur le fuseau de l'ordinateur
    // donne les heures murales de la maison). Comparaison par journée, sur
    // la première étape non dérivée qui a un relevé : une journée traversant
    // plusieurs fuseaux n'est vue que par elle — la mention reste un conseil
    // de vérification. null sans journée décalée, et tant que la comparaison
    // est impossible (météo coupée, relevés pas là, fuseau inconnu, pas de
    // résolution par journée). Le réglage manuel ne dispense PAS de
    // l'avertissement : c'est une information, pas une erreur — l'utilisateur
    // peut avoir une raison (appareil photo resté à l'heure française).
    function offsetMismatch() {
        const { timeline, utcOffset } = S();
        if (!settings.enabled || !timeline || typeof utcOffset?.forDay !== 'function') return null;
        if (mismatchMemo.timeline !== timeline || mismatchMemo.revision !== revision || mismatchMemo.utcOffset !== utcOffset) {
            const days = [];
            for (const day of timeline.days || []) {
                if (!Number.isFinite(day.first) || !Number.isFinite(day.last)) continue;
                let cell = null;
                for (let i = Math.max(0, day.first); i <= day.last && i < (timeline.stops || []).length; i++) {
                    const stop = timeline.stops[i];
                    if (!stop || isDerivedStop(stop) || !Number.isFinite(stop.lat) || !Number.isFinite(stop.lon)) continue;
                    const entry = known.get(pointKey(stop, day.date));
                    if (entry?.cell) { cell = entry.cell; break; }
                }
                if (!cell?.timezone) continue;
                const placeMinutes = zoneOffsetMinutes(cell.timezone, day.date);
                const parcoursMinutes = utcOffset.forDay(day.date);
                if (!Number.isFinite(placeMinutes) || !Number.isFinite(parcoursMinutes)) continue;
                if (placeMinutes !== parcoursMinutes) {
                    days.push({ date: day.date, parcoursMinutes, placeMinutes, timeZone: cell.timezone });
                }
            }
            mismatchMemo = {
                timeline, revision, utcOffset,
                value: days.length ? { days, text: mismatchText(days) } : null,
            };
        }
        return mismatchMemo.value;
    }

    // --- Section de l'onglet Données --------------------------------------------

    // Les deux contrôles d'une correction (select de ciel + champ de
    // température), partagés entre les lignes de moments et les lignes
    // d'étapes : même markup, mêmes règles de saisie. `commit` reçoit le
    // patch ({ sky } ou { temp }, null pour effacer) ; `readTemp` relit la
    // température enregistrée, rétablie après une saisie invalide.
    function fixControls({ labels, fix, commit, readTemp }) {
        const unit = currentTemperatureUnit();
        const bounds = temperatureInputRange(unit);
        const symbol = unit === 'f' ? '°F' : '°C';
        const sky = document.createElement('select');
        sky.className = 'form-select form-select-sm parcours-weather-sky';
        sky.setAttribute('aria-label', labels.sky);
        sky.append(new Option(t('Selon le relevé'), ''));
        for (const value of SKIES) sky.append(new Option(skyLabel(value), value));
        const temp = document.createElement('input');
        temp.type = 'number';
        temp.min = String(bounds.min);
        temp.max = String(bounds.max);
        temp.className = 'form-control form-control-sm parcours-weather-temp';
        temp.placeholder = symbol;
        temp.setAttribute('aria-label', `${labels.temp} (${symbol})`);
        sky.value = fix?.sky || '';
        // La correction enregistrée est en °C ; le champ montre l'unité
        // choisie. La reconversion est arrondie au degré : un aller-retour
        // peut donc différer d'un degré Celsius (documenté).
        temp.value = Number.isFinite(fix?.temp) ? String(toDisplayUnit(fix.temp, unit)) : '';
        sky.addEventListener('change', () => commit({ sky: sky.value || null }));
        temp.addEventListener('change', () => {
            const value = temp.value.trim() === '' ? null : Math.round(Number(temp.value));
            const valid = value === null
                || (Number.isFinite(value) && value >= bounds.min && value <= bounds.max);
            if (valid) commit({ temp: value === null ? null : fromDisplayUnit(value, unit) });
            else {
                const kept = readTemp();
                temp.value = Number.isFinite(kept) ? String(toDisplayUnit(kept, unit)) : '';
            }
        });
        return { sky, temp };
    }

    function fixRow(date, slot) {
        const row = document.createElement('div');
        row.className = 'parcours-weather-fix';
        const label = document.createElement('span');
        label.className = 'small';
        label.textContent = slotLabel(slot);
        const { sky, temp } = fixControls({
            labels: {
                sky: t('Temps : ${slot}', { slot: slotLabel(slot) }),
                temp: t('Température : ${slot}', { slot: slotLabel(slot) }),
            },
            fix: settings.fixes[date]?.[slot],
            commit: (patch) => save({ ...settings, fixes: withFix(settings.fixes, date, slot, patch) }),
            readTemp: () => settings.fixes[date]?.[slot]?.temp,
        });
        sky.dataset.slot = slot;
        temp.dataset.slot = slot;
        row.append(label, sky, temp);
        return row;
    }

    // Étapes corrigeables d'une journée : non dérivées (ni bases ni retours
    // parking), à heure d'arrivée connue et clé présente, dans l'ordre de
    // visite.
    function correctableStops(timeline, dayIndex) {
        const day = timeline?.days?.[dayIndex];
        if (!day || !Number.isFinite(day.first) || !Number.isFinite(day.last)) return [];
        const out = [];
        for (let i = Math.max(0, day.first); i <= day.last && i < (timeline?.stops || []).length; i++) {
            const stop = timeline.stops[i];
            if (!stop || isDerivedStop(stop) || !Number.isFinite(stop.arrivalMin)) continue;
            if (typeof stop.key !== 'string' || !stop.key) continue;
            out.push(stop);
        }
        return out;
    }

    // Ligne de correction d'une étape : heure d'arrivée et nom (tronqué à
    // l'affichage, complet en title avec la clé), puis les mêmes contrôles
    // qu'une ligne de moment.
    function stopFixRow(stop) {
        const row = document.createElement('div');
        row.className = 'parcours-weather-fix parcours-weather-stop-fix';
        row.dataset.stopKey = stop.key;
        const label = document.createElement('span');
        label.className = 'small parcours-weather-stop-name';
        const name = stop.name || stop.key;
        label.textContent = `${minutesToTime(stop.arrivalMin)} ${name}`;
        label.title = `${name} (${stop.key})`;
        const { sky, temp } = fixControls({
            labels: {
                sky: t('Temps : ${name}', { name }),
                temp: t('Température : ${name}', { name }),
            },
            fix: settings.stop_fixes[stop.key],
            commit: (patch) => save({ ...settings, stop_fixes: withStopFix(settings.stop_fixes, stop.key, patch) }),
            readTemp: () => settings.stop_fixes[stop.key]?.temp,
        });
        row.append(label, sky, temp);
        return row;
    }

    function dayRow(day, index) {
        const row = document.createElement('li');
        row.dataset.date = day.date;
        const head = document.createElement('div');
        head.className = 'd-flex align-items-baseline gap-2';
        const text = document.createElement('span');
        text.className = 'flex-grow-1 small';
        const name = document.createElement('strong');
        name.textContent = formatDay(day.date, { weekday: 'short', day: 'numeric', month: 'short' });
        const summary = document.createElement('span');
        summary.className = 'parcours-weather-summary';
        const estimated = document.createElement('span');
        estimated.className = 'parcours-weather-estimated text-muted';
        estimated.hidden = true;
        estimated.textContent = ' · ' + t('heures estimées');
        estimated.title = t('Sans trace, photo ni heure épinglée, les heures de cette journée sont supposées : la météo peut être décalée. Épinglez l’heure d’une étape pour la caler.');
        text.append(name, ' ', summary, estimated);
        const panel = document.createElement('div');
        panel.id = `parcoursWeatherDay-${day.date}`;
        panel.hidden = !openDays.has(day.date);
        for (const slot of daySlots(S().timeline, index)) panel.append(fixRow(day.date, slot));
        const stops = correctableStops(S().timeline, index);
        if (stops.length) {
            const stopsHead = document.createElement('div');
            stopsHead.className = 'parcours-weather-stops-head text-muted small';
            stopsHead.textContent = t('Par étape');
            panel.append(stopsHead);
            for (const stop of stops) panel.append(stopFixRow(stop));
        }
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn btn-link btn-sm p-0 parcours-weather-edit';
        toggle.textContent = t('Corriger');
        toggle.setAttribute('aria-controls', panel.id);
        toggle.setAttribute('aria-expanded', String(!panel.hidden));
        toggle.addEventListener('click', () => {
            panel.hidden = !panel.hidden;
            if (panel.hidden) openDays.delete(day.date);
            else openDays.add(day.date);
            toggle.setAttribute('aria-expanded', String(!panel.hidden));
        });
        head.append(text, toggle);
        row.append(head, panel);
        return row;
    }

    // La liste n'est rebâtie que si les journées ou leurs étapes corrigeables
    // changent : corriger un moment ou une étape ne fait pas perdre le focus.
    function renderDays() {
        const list = el('parcoursWeatherDays');
        if (!list) return;
        const { timeline } = S();
        const days = settings.enabled ? timeline?.days || [] : [];
        const signature = JSON.stringify([contextId, currentTemperatureUnit(), days.map((day, i) => [
            day.date,
            daySlots(timeline, i),
            correctableStops(timeline, i).map((stop) => [stop.key, stop.name, Math.round(stop.arrivalMin)]),
        ])]);
        if (signature !== listSignature) {
            listSignature = signature;
            list.replaceChildren(...days.map(dayRow));
        }
        [...list.children].forEach((row, i) => {
            const text = dayText(i);
            const corrected = !!settings.fixes[row.dataset.date]
                || correctableStops(timeline, i).some((stop) => settings.stop_fixes[stop.key]);
            row.querySelector('.parcours-weather-summary').textContent = text
                ? (corrected ? t('${text} (corrigé)', { text }) : text)
                : (request.state === 'loading' ? t('en attente…') : t('pas de relevé'));
            // La signature des lignes porte sur dates et moments seulement :
            // une trace ajoutée ou une heure épinglée ne les rebâtit pas,
            // alors la mention suit l'ancrage à chaque passage.
            const estimated = row.querySelector('.parcours-weather-estimated');
            if (estimated) estimated.hidden = !dayTimeEstimated(timeline, i);
        });
    }

    function render() {
        deps.syncAttribution();
        const card = el('parcoursWeatherCard');
        if (!card) return;
        card.hidden = !S().inputs;
        const enabled = el('parcoursWeatherEnabled');
        if (enabled) enabled.checked = settings.enabled;
        const details = el('parcoursWeatherDetails');
        if (details) details.hidden = !settings.enabled;
        const badgeSelect = el('parcoursWeatherBadge');
        if (badgeSelect) badgeSelect.value = settings.badge;
        const ambience = el('parcoursWeatherAmbience');
        if (ambience) ambience.value = settings.ambience;
        const light = el('parcoursWeatherLight');
        if (light) light.checked = settings.light;
        const umbrellaBox = el('parcoursWeatherUmbrella');
        if (umbrellaBox) umbrellaBox.checked = settings.umbrella;
        // Réglages de Style qui attendent une météo : dire où l'activer.
        for (const hint of document.querySelectorAll('[data-weather-off-hint]')) {
            hint.hidden = settings.enabled || contextId === null;
        }
        const show = el('btnParcoursWeatherShow');
        if (show) show.hidden = showcase() === null;
        const status = el('parcoursWeatherStatus');
        if (status) {
            status.classList.toggle('text-danger', request.state === 'error');
            status.textContent = !settings.enabled ? ''
                : request.state === 'loading' ? t('Lecture de la météo : ${done} / ${total} étapes…', request)
                    : request.state === 'error' ? request.message || t('Service météo injoignable.') : '';
        }
        const retry = el('btnParcoursWeatherRetry');
        if (retry) {
            retry.hidden = !(settings.enabled && request.state === 'error' && request.code !== 'refused');
        }
        const hint = el('parcoursWeatherHint');
        if (hint) {
            const days = S().timeline?.days?.length || 0;
            hint.textContent = !settings.enabled ? t('Désactivée')
                : status?.textContent || (days === 1 ? dayText(0) : t('${n} journées', { n: days }));
            hint.classList.toggle('is-warning', settings.enabled && request.state === 'error');
        }
        const mismatch = offsetMismatch();
        const offsetAlert = el('parcoursWeatherOffset');
        if (offsetAlert) {
            offsetAlert.hidden = !mismatch;
            const offsetText = el('parcoursWeatherOffsetText');
            if (mismatch && offsetText) offsetText.textContent = mismatch.text;
        }
        // Cache serveur (tous parcours) : ligne d'information et bouton de
        // vidage, visibles seulement quand le relevé est connu. Le bouton
        // disparaît quand il n'y a rien à oublier.
        const cacheLine = el('parcoursWeatherCache');
        if (cacheLine) {
            const count = cacheStats?.count;
            const size = cacheSizeText(cacheStats?.bytes);
            cacheLine.textContent = !settings.enabled || !Number.isFinite(count) ? ''
                : count === 0 ? t('Cache météo vide.')
                    : count === 1 ? t('Cache : 1 journée (${size})', { size })
                        : t('Cache : ${n} journées (${size})', { n: count, size });
        }
        const clearCache = el('btnParcoursWeatherCacheClear');
        if (clearCache) {
            clearCache.hidden = !settings.enabled || !(cacheStats?.count > 0)
                || request.state === 'loading';
        }
        renderDays();
    }

    function bind() {
        // Préférence globale changée sans rechargement : les résumés sont
        // reformatés, les champs rebâtis dans la nouvelle unité (leur
        // signature la porte), et la carte / les panneaux sont redessinés.
        document.addEventListener(TEMPERATURE_UNIT_EVENT, () => {
            const unit = currentTemperatureUnit();
            if (unit === displayedTemperatureUnit) return;
            displayedTemperatureUnit = unit;
            revision++;
            render();
            deps.changed();
        });
        el('parcoursWeatherEnabled')?.addEventListener('change', async (event) => {
            if (contextId === null) return;
            const on = event.target.checked;
            // Coupée pendant une demande : la suite n'est plus attendue.
            seq++;
            loading = 0;
            request = { state: 'idle', message: '', done: 0, total: 0 };
            // L'activation ensemence l'apparence préférée seulement dans un
            // parcours encore vierge. `enabled` ne fait jamais partie de cet
            // héritage : chaque parcours garde son accord propre.
            const item = S().listing.find((entry) => entry.id === contextId);
            const inherited = on && hasNoStoredWeather(item) ? appearancePreference() : {};
            save({ ...settings, ...inherited, enabled: on });
            if (on) await ensure();
        });
        el('parcoursWeatherBadge')?.addEventListener('change', (event) => {
            if (contextId === null) return;
            save({ ...settings, badge: event.target.value });
            rememberAppearance();
        });
        el('parcoursWeatherAmbience')?.addEventListener('change', (event) => {
            if (contextId === null) return;
            save({ ...settings, ambience: event.target.value });
            rememberAppearance();
        });
        el('parcoursWeatherLight')?.addEventListener('change', (event) => {
            if (contextId === null) return;
            save({ ...settings, light: event.target.checked });
            rememberAppearance();
        });
        el('parcoursWeatherUmbrella')?.addEventListener('change', (event) => {
            if (contextId === null) return;
            save({ ...settings, umbrella: event.target.checked });
            rememberAppearance();
        });
        el('btnParcoursWeatherShow')?.addEventListener('click', () => {
            const q = showcase();
            if (q !== null) deps.playFrom(q);
        });
        el('btnParcoursWeatherRetry')?.addEventListener('click', () => {
            request = { state: 'idle', message: '', done: 0, total: 0 };
            ensure();
        });
        el('btnParcoursWeatherCacheClear')?.addEventListener('click', () => {
            if (request.state === 'loading') return;
            const count = cacheStats?.count || 0;
            const message = count === 1
                ? t('Vider le cache de la météo (1 journée) ? Chaque relevé sera redemandé au service en ligne au prochain besoin.')
                : t('Vider le cache de la météo (${n} journées) ? Chaque relevé sera redemandé au service en ligne au prochain besoin.', { n: count });
            showConfirmation(
                message,
                t('Vider le cache de la météo'),
                async () => {
                    let body;
                    try {
                        body = await deps.fetchJson('/api/parcours/weather/cache', { method: 'DELETE' });
                    } catch (error) {
                        showToast(error.message, 'error');
                        return;
                    }
                    // Les relevés déjà résolus en mémoire restent affichés :
                    // vider `known` relancerait aussitôt leur téléchargement,
                    // à l'inverse du geste demandé. Ils ne sont pas relus ;
                    // au changement de parcours (ou après rechargement), ils
                    // seront redemandés puisque le cache serveur est vide.
                    dropKnownOnContextChange = true;
                    cacheStats = { count: 0, final: 0, provisional: 0, bytes: 0 };
                    render();
                    const removed = body?.removed || 0;
                    showToast(removed === 1
                        ? t('1 journée de météo oubliée.')
                        : t('${n} journées de météo oubliées.', { n: removed }), 'success');
                },
                null,
                { danger: true, confirmText: t('Vider') },
            );
        });
        el('btnParcoursWeatherOffsetTracks')?.addEventListener('click', () => deps.revealTracks());
        loadCacheStats();
    }

    return {
        bind, setContext, ensure, render, badge, dayText, dayTextOf, tripText, daySunText, credited,
        corner: () => settings.badge,
        scene, umbrella, stopWeather, legTemp, tempAt, temperatures,
        temperatureUnit: currentTemperatureUnit,
        temperatureAt: (qf) => temperatureAt(temperatures()?.curve, qf),
        revision: () => revision,
        // Heure équivalente du soleil pour l'éclairage 3D, null sans lumière.
        lightClock: (qf) => (settings.enabled && settings.light ? lightClockAt(track(), qf) : null),
        snapshot: () => ({
            ...settings,
            request: { ...request },
            days: (S().timeline?.days || []).map((day, i) => ({ date: day.date, text: dayText(i) })),
            credited: credited(),
            showcaseQ: showcase(),
            offsetMismatch: offsetMismatch(),
        }),
    };
}
