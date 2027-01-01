// Prototype « globe de toutes les trouvailles » (page /proto/globe) : page
// autonome, rien n'est branché sur « Mes Géocaches » ni enregistré.
//
// Paramètres d'adresse, pour les mesures : `repeat` (points multipliés),
// `duration` (s), `base=satellite`, `paused=1`.

import { basemapDef, loadMapLibre } from './survol3d_map.js';
import { buildStory, dayAt, poseAt } from './globe3d_story.mjs';
import { createPointsLayer } from './globe3d_points.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(location.search);
const BANNER_S = 2.2;
const TYPE_FALLBACK = '#ffb703';
const VECTOR = { ocean: '#0b2036', land: '#27445c', visited: '#3f7f86', border: '#7fa3b8' };

const json = async (url) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} : ${response.status}`);
    return response.json();
};
const dayNumber = (ymd) => Math.floor(Date.parse(`${ymd}T00:00:00Z`) / 86400000);
const dateText = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function readPoints(payload, repeat) {
    const p = { day: [], lat: [], lon: [], type: [], country: [] };
    for (let i = 0; i < payload.count; i += 1) {
        const type = payload.dicts.cache_type[payload.cache_type[i]] || '';
        // Les « locationless » n'ont pas de vrai lieu : elles enverraient la
        // caméra à une position fictive.
        if (!payload.date[i] || payload.lat[i] === null || /locationless/i.test(type)) continue;
        for (let r = 0; r < repeat; r += 1) {
            const off = () => (r ? (Math.random() - 0.5) * 2 : 0);
            p.day.push(dayNumber(payload.date[i]));
            p.lat.push(Math.min(Math.max(payload.lat[i] + off(), -84), 84));
            p.lon.push(payload.lon[i] + off());
            p.type.push(type);
            p.country.push(payload.dicts.zone_country[payload.zone_country[i]] || null);
        }
    }
    return p;
}

// Première trouvaille de chaque pays : allume le pays, ouvre le bandeau.
function countryFirsts(points, story) {
    const first = new Map();
    points.country.forEach((id, i) => {
        if (id && story.at[i] < (first.get(id) ?? Infinity)) first.set(id, story.at[i]);
    });
    return [...first].map(([id, at]) => ({ id, at })).sort((a, b) => a.at - b.at);
}

function style(countries) {
    return {
        version: 8,
        projection: { type: 'globe' },
        sources: {
            countries: { type: 'geojson', data: countries, promoteId: 'id' },
            satellite: { type: 'raster', tileSize: 256, maxzoom: 15, tiles: [basemapDef('eoxSatellite2016').url], attribution: basemapDef('eoxSatellite2016').attribution },
        },
        layers: [
            { id: 'ocean', type: 'background', paint: { 'background-color': VECTOR.ocean } },
            {
                id: 'land', type: 'fill', source: 'countries',
                paint: {
                    'fill-color': ['case', ['boolean', ['feature-state', 'visited'], false], VECTOR.visited, VECTOR.land],
                    'fill-color-transition': { duration: 0 },
                },
            },
            { id: 'satellite', type: 'raster', source: 'satellite', layout: { visibility: 'none' } },
            { id: 'borders', type: 'line', source: 'countries', paint: { 'line-color': VECTOR.border, 'line-opacity': 0.55, 'line-width': 0.8 } },
        ],
        sky: { 'atmosphere-blend': 0.85 },
    };
}

async function main() {
    const [payload, countries, colors] = await Promise.all([
        json('/api/stats/finds'), json('/static/geo/countries.json'), json('/static/json/defaultGcColors.json'), loadMapLibre(),
    ]);
    const points = readPoints(payload, Math.max(1, Number(query.get('repeat')) || 1));
    if (!points.day.length) { $('status').textContent = 'Aucune trouvaille à afficher : importez d’abord votre fichier My Finds.'; return; }
    const names = new Map(countries.features.map((f) => [f.properties.id, f.properties.name_fr || f.properties.name]));

    const map = new window.maplibregl.Map({
        container: 'globe', style: style(countries), center: [0, 20], zoom: 1, maxPitch: 75,
        fadeDuration: 0, attributionControl: { compact: true }, canvasContextAttributes: { antialias: true },
    });
    await new Promise((resolve) => { map.once('style.load', resolve); });

    const state = { t: 0, playing: false, last: null, free: false, story: null, firsts: [], layer: null, visited: 0 };
    const numbers = new Intl.NumberFormat('fr-FR');

    function setDuration(seconds) {
        const part = state.story ? state.t / state.story.duration : 0;
        state.story = buildStory(points, { duration: seconds });
        state.firsts = countryFirsts(points, state.story);
        if (state.layer) map.removeLayer('finds');
        state.layer = createPointsLayer({ points, story: state.story, colorOf: (i) => colors[points.type[i]] || TYPE_FALLBACK });
        map.addLayer(state.layer);
        $('scenes').textContent = `${state.story.scenes.length} étapes, regroupées à ${numbers.format(state.story.radiusKm)} km`;
        show(part * state.story.duration);
    }

    function show(t) {
        const { story, layer, firsts } = state;
        state.t = Math.min(Math.max(t, 0), story.duration);
        const pose = poseAt(story, state.t, {
            minDim: Math.min(map.getCanvas().clientWidth, map.getCanvas().clientHeight),
            maxZoom: Number($('near').value), tilt: Number($('tilt').value),
        });
        if (!state.free) map.jumpTo({ center: [pose.lon, pose.lat], zoom: pose.zoom, pitch: pose.pitch, bearing: 0 });
        layer.now = state.t;
        layer.size = window.devicePixelRatio * (2.4 + 0.9 * Math.max(pose.planetZoom - 1.5, 0));
        map.triggerRepaint();

        let seen = 0;
        while (seen < firsts.length && firsts[seen].at <= state.t) seen += 1;
        for (; state.visited < seen; state.visited += 1) map.setFeatureState({ source: 'countries', id: firsts[state.visited].id }, { visited: true });
        for (; state.visited > seen; state.visited -= 1) map.setFeatureState({ source: 'countries', id: firsts[state.visited - 1].id }, { visited: false });

        const latest = firsts[seen - 1];
        const on = Boolean(latest) && state.t - latest.at < BANNER_S && state.t < story.lastFind;
        $('banner').classList.toggle('on', on);
        if (on) $('bannerName').textContent = names.get(latest.id) || latest.id;
        $('date').textContent = dateText.format(dayAt(story, state.t) * 86400000);
        $('countries').textContent = `${seen} pays`;
        $('seek').value = state.t / story.duration;
    }
    map.on('render', () => { if (state.layer) $('count').textContent = `${numbers.format(state.layer.drawn)} trouvailles`; });

    function frame(now) {
        if (!state.playing) return;
        if (state.last !== null) show(state.t + Math.min(now - state.last, 100) / 1000);
        state.last = now;
        if (state.t >= state.story.duration) { play(false); return; }
        requestAnimationFrame(frame);
    }
    function play(on) {
        if (on === state.playing) return;
        if (on && state.t >= state.story.duration) state.t = 0;
        state.playing = on;
        state.last = null;
        state.free = false;
        $('play').textContent = on ? 'Pause' : 'Lire';
        if (on) requestAnimationFrame(frame);
    }

    $('play').onclick = () => play(!state.playing);
    $('seek').oninput = (e) => { state.free = false; show(Number(e.target.value) * state.story.duration); };
    $('near').oninput = () => show(state.t);
    $('tilt').oninput = () => show(state.t);
    $('duration').onchange = (e) => setDuration(Number(e.target.value));
    $('base').onchange = (e) => {
        map.setLayoutProperty('satellite', 'visibility', e.target.value === 'satellite' ? 'visible' : 'none');
    };
    // Tourner le globe à la main met en pause et lâche la caméra.
    for (const type of ['dragstart', 'rotatestart', 'zoomstart']) {
        map.on(type, (e) => { if (e.originalEvent) { play(false); state.free = true; } });
    }
    window.addEventListener('resize', () => show(state.t));

    if (query.get('base') === 'satellite') { $('base').value = 'satellite'; $('base').onchange({ target: $('base') }); }
    setDuration(Number(query.get('duration')) || Number($('duration').value));
    $('status').hidden = true;
    window.globeProto = { map, state, show, play, points };
    if (query.get('paused') !== '1') play(true);
}

main().catch((error) => {
    console.error(error);
    $('status').hidden = false;
    $('status').textContent = `Le globe n’a pas pu s’ouvrir : ${error.message}`;
});
