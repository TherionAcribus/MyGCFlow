// Page Parcours, vue 3D (MyGCFlow_Plan_Survol_3D.md, lots 3 et suivants).
//
// La carte MapLibre est montée DANS le viewport OpenLayers, sous ses
// canevas : mapgl.js reste l'hôte (moteur, saut, popups), ses deux pipelines
// d'enregistrement composent tous les canevas du viewport — la carte 3D y
// entre donc avec l'habillage, les panneaux et les images. En vue 3D, les
// couches OpenLayers de carte sont masquées (et le restent si un réglage les
// rallume ou si un module en ajoute), les interactions OpenLayers coupées :
// la souris va à la carte 3D. Tout est restitué en sortie.
//
// MapLibre (~1 Mo) n'est chargé qu'à la première bascule.

import {
    basemapDef, createSurvolMap, loadMapLibre, skySpec,
} from './survol3d_map.js';
import {
    elevationQuery, elevationTable, stopMarkers, timelineSource, timelineTrail,
} from './survol3d_route.mjs';
import { trailColorFor } from './parcours_style.mjs';

const ELEVATION_CHUNK = 20000;

// Réglages 3D de la page (préférence `survol3d`) : contrôle → clé.
const CONTROLS = Object.freeze({
    basemap: { id: 'p3dBasemap', kind: 'select' },
    terrain: { id: 'p3dTerrain', kind: 'check' },
    exaggeration: { id: 'p3dExaggeration', kind: 'number', out: (v) => `× ${v.toFixed(1)}` },
    hillshade: { id: 'p3dHillshade', kind: 'check' },
    sky: { id: 'p3dSky', kind: 'check' },
    lighting: { id: 'p3dLighting', kind: 'check' },
    pitch: { id: 'p3dPitch', kind: 'number', out: (v) => `${v}°` },
    zoom: { id: 'p3dZoom', kind: 'number', out: (v) => v.toFixed(1) },
    auto_zoom: { id: 'p3dAutoZoom', kind: 'check' },
    orientation: { id: 'p3dOrientation', kind: 'select' },
    prepare: { id: 'p3dPrepare', kind: 'check' },
    hold_tiles: { id: 'p3dHoldTiles', kind: 'check' },
});

const el = (id) => document.getElementById(id);

// deps : { getMap() (carte OpenLayers), getState() → { timeline, ordered,
// msPerQuantum }, getStyle() (points.parcours_style normalisé),
// saveSettings(patch), t }
export function createParcours3d(deps) {
    let active = false;
    let entering = null;
    let survolMap = null;
    let host = null;
    let restoreOl = null;
    let data = null;           // { timeline, trail, source, stops }
    let overview = null;
    let error = null;
    let dataRevision = 0;

    const settings = () => ({ ...(window.userSettings?.survol3d || {}) });
    const exaggeration = () => (settings().terrain ? Number(settings().exaggeration) || 1 : 0);

    // « Automatique » : photos aériennes IGN si toutes les étapes comptées
    // sont en France, Stadia Outdoors sinon.
    function resolvedBasemap() {
        const wanted = settings().basemap || 'auto';
        if (wanted !== 'auto') return wanted;
        const counted = (data?.timeline?.stops || []).filter((s) => s.kind !== 'place' && s.kind !== 'base');
        const inFrance = counted.length > 0 && counted.every((s) => s.country === 'France');
        return inFrance ? 'ignOrtho' : 'stadiaOutdoors';
    }

    function currentBasemapDef() {
        return basemapDef(resolvedBasemap(), { stadiaKey: (window.userSettings?.stadia_api_key || '').trim() });
    }

    function trailColor() {
        return trailColorFor(deps.getStyle(), 0, null);
    }

    // --- OpenLayers mis de côté ---------------------------------------------------

    // Masque les couches de carte (sauf celles marquées `survol3dKeep`, qui
    // portent les calques 2D), coupe les interactions ; renvoie la
    // restitution. Une couche rallumée ou ajoutée pendant la vue 3D est
    // remasquée, et sa visibilité voulue retenue pour la sortie.
    function setOlAside(olMap) {
        const saved = new Map();
        const keys = [];
        let applying = false;
        const setVisible = (layer, visible) => {
            applying = true;
            try { layer.setVisible(visible); } finally { applying = false; }
        };
        const hide = (layer) => {
            if (layer.get('survol3dKeep')) return;
            if (!saved.has(layer)) saved.set(layer, layer.getVisible());
            setVisible(layer, false);
            keys.push(layer.on('change:visible', () => {
                if (applying) return;
                saved.set(layer, layer.getVisible());
                if (layer.getVisible()) setVisible(layer, false);
            }));
        };
        olMap.getLayers().forEach(hide);
        keys.push(olMap.getLayers().on('add', (event) => hide(event.element)));
        const interactions = [];
        olMap.getInteractions().forEach((interaction) => {
            interactions.push([interaction, interaction.getActive()]);
            interaction.setActive(false);
        });
        olMap.getViewport().classList.add('is-survol3d');
        return () => {
            window.ol?.Observable?.unByKey(keys);
            saved.forEach((visible, layer) => setVisible(layer, visible));
            for (const [interaction, wasActive] of interactions) interaction.setActive(wasActive);
            olMap.getViewport().classList.remove('is-survol3d');
            olMap.render();
        };
    }

    // --- Données ------------------------------------------------------------------

    async function fetchElevations(points) {
        const values = [];
        for (let i = 0; i < points.length; i += ELEVATION_CHUNK) {
            const response = await fetch('/api/parcours/elevation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ points: points.slice(i, i + ELEVATION_CHUNK) }),
            });
            const body = await response.json();
            if (!response.ok || !Array.isArray(body.elevations)) throw new Error(body.message || response.status);
            values.push(...body.elevations);
        }
        return values;
    }

    // (Re)lit la chronologie de la page : trait, étapes, altitudes (en tâche
    // de fond : la carte s'affiche sans elles, la vue d'ensemble les prend
    // à leur arrivée).
    async function refreshData() {
        const revision = ++dataRevision;
        const { timeline, ordered, msPerQuantum } = deps.getState();
        if (!timeline?.stops?.length) {
            data = null;
            applyData();
            return;
        }
        data = {
            timeline,
            trail: timelineTrail(timeline),
            stops: stopMarkers(timeline, ordered, deps.getStyle()),
            source: timelineSource(timeline, { msPerQuantum: msPerQuantum || 100 }),
            elevations: null,
        };
        applyData();
        try {
            const table = elevationTable(timeline, await fetchElevations(elevationQuery(timeline)));
            if (revision !== dataRevision || !data) return;
            data.elevations = table;
            data.source = timelineSource(timeline, { msPerQuantum: msPerQuantum || 100, elevations: table });
            computeOverview();
            showOverview();
        } catch (err) {
            error = `altitudes : ${err.message}`;
        }
    }

    function applyData() {
        if (!survolMap) return;
        survolMap.setTrail(data?.trail.points || [], trailColor());
        survolMap.setProgress(0);
        survolMap.setStops(data?.stops || []);
        survolMap.setHead(null);
        computeOverview();
        showOverview();
    }

    function computeOverview() {
        const map = survolMap?.map;
        const pts = data?.trail.points || [];
        if (!map || !pts.length) { overview = null; return; }
        const maplibregl = window.maplibregl;
        const bounds = new maplibregl.LngLatBounds(pts[0], pts[0]);
        for (const p of pts) bounds.extend(p);
        const cam = map.cameraForBounds(bounds, { padding: 70, bearing: 0 });
        const center = cam?.center ? maplibregl.LngLat.convert(cam.center) : bounds.getCenter();
        let elevation = 0;
        if (data.elevations) {
            const values = [...data.elevations.stops].sort((a, b) => a - b);
            elevation = (values[Math.floor(values.length / 2)] || 0) * exaggeration();
        }
        overview = { center: [center.lng, center.lat], zoom: Math.min(16, (cam?.zoom ?? 12) - 0.4), pitch: 45, bearing: 0, elevation };
    }

    function showOverview() {
        if (survolMap && overview) survolMap.map.jumpTo(overview);
    }

    // --- Bascule ------------------------------------------------------------------

    async function enter() {
        if (active) return true;
        if (entering) return entering;
        entering = (async () => {
            const olMap = deps.getMap();
            if (!olMap) return false;
            try {
                await loadMapLibre();
            } catch (err) {
                error = `MapLibre : ${err.message}`;
                return false;
            }
            // Hôte positionné sur tout le viewport, carte dans un conteneur
            // intérieur : MapLibre pose `position: relative` sur le sien.
            host = document.createElement('div');
            host.className = 'parcours-3d-host';
            const inner = document.createElement('div');
            inner.className = 'parcours-3d-map';
            host.append(inner);
            olMap.getViewport().prepend(host);
            await refreshDataNow();
            survolMap = createSurvolMap(inner, {
                basemap: currentBasemapDef(),
                trailColor: trailColor(),
                preserveDrawingBuffer: true,
                // Coin libre : titre en haut à gauche, ligne d'infos en haut à droite.
                navigation: 'bottom-left',
                onError: (event) => { error = `${event.sourceId || 'carte'} : ${event.error?.message || event.error || '?'}`; },
            });
            restoreOl = setOlAside(olMap);
            await survolMap.ready;
            applySettings();
            applyData();
            olMap.on('change:size', onOlResize);
            active = true;
            syncButton();
            return true;
        })();
        try {
            return await entering;
        } finally {
            entering = null;
        }
    }

    // Chronologie lue avant la création de la carte : la vue d'ensemble et le
    // fond « auto » en dépendent.
    async function refreshDataNow() {
        const { timeline, ordered, msPerQuantum } = deps.getState();
        data = timeline?.stops?.length ? {
            timeline,
            trail: timelineTrail(timeline),
            stops: stopMarkers(timeline, ordered, deps.getStyle()),
            source: timelineSource(timeline, { msPerQuantum: msPerQuantum || 100 }),
            elevations: null,
        } : null;
    }

    function exit() {
        if (!active) return;
        active = false;
        deps.getMap()?.un('change:size', onOlResize);
        restoreOl?.();
        restoreOl = null;
        survolMap?.map.remove();
        survolMap = null;
        host?.remove();
        host = null;
        syncButton();
    }

    function onOlResize() {
        survolMap?.map.resize();
        computeOverview();
    }

    async function setEnabled(enabled) {
        if (enabled) {
            const ok = await enter();
            if (ok) void refreshData();
        } else {
            exit();
        }
        save({ enabled: active });
        return active;
    }

    // --- Réglages -----------------------------------------------------------------

    function save(patch) {
        if (window.userSettings) window.userSettings.survol3d = { ...settings(), ...patch };
        deps.saveSettings({ survol3d: patch });
    }

    function readControl(key) {
        const control = CONTROLS[key];
        const input = el(control.id);
        if (control.kind === 'check') return input.checked;
        if (control.kind === 'number') return Number(input.value);
        return input.value;
    }

    function syncOutput(key) {
        const control = CONTROLS[key];
        const out = control.out && el(`${control.id}Out`);
        if (out) out.textContent = control.out(Number(el(control.id).value));
    }

    function showSettings() {
        const values = settings();
        for (const [key, control] of Object.entries(CONTROLS)) {
            const input = el(control.id);
            if (!input || values[key] === undefined) continue;
            if (control.kind === 'check') input.checked = values[key] === true;
            else input.value = String(values[key]);
            syncOutput(key);
        }
    }

    // Réglages qui touchent la carte au repos (la caméra de lecture suit au
    // lot 4).
    function applySettings() {
        if (!survolMap) return;
        const values = settings();
        survolMap.setTerrain(exaggeration());
        survolMap.setHillshade(values.hillshade === true);
        survolMap.map.setSky(values.sky === false
            ? { 'atmosphere-blend': 0, 'sky-color': '#000000', 'horizon-color': '#000000', 'fog-color': '#000000', 'fog-ground-blend': 1, 'horizon-fog-blend': 0, 'sky-horizon-blend': 0 }
            : skySpec(null));
    }

    function syncButton() {
        const button = el('btnParcours3d');
        if (button) button.setAttribute('aria-pressed', String(active));
        const block = el('parcours3dSettings');
        if (block) block.hidden = !active;
    }

    function bind() {
        el('btnParcours3d')?.addEventListener('click', (event) => {
            event.currentTarget.blur();
            void setEnabled(!active);
        });
        showSettings();
        for (const [key, control] of Object.entries(CONTROLS)) {
            const input = el(control.id);
            if (!input) continue;
            input.addEventListener(control.kind === 'number' ? 'input' : 'change', () => {
                syncOutput(key);
                save({ [key]: readControl(key) });
                if (!survolMap) return;
                if (key === 'basemap') survolMap.setBasemap(currentBasemapDef());
                else if (key === 'terrain' || key === 'exaggeration') {
                    applySettings();
                    computeOverview();
                } else applySettings();
            });
        }
        syncButton();
    }

    return {
        bind,
        enter,
        exit,
        setEnabled,
        active: () => active,
        // Vue 3D retenue (préférence) : rétablie au chargement de la page.
        restore() {
            if (settings().enabled === true && !active) void setEnabled(true);
        },
        // La chronologie ou le style de la page a changé.
        timelineChanged() {
            if (active) void refreshData();
        },
        styleChanged() {
            if (!active || !data) return;
            data.stops = stopMarkers(data.timeline, deps.getState().ordered, deps.getStyle());
            survolMap.setStops(data.stops);
            survolMap.setTrail(data.trail.points, trailColor());
        },
        // Relevé pour les tests (getParcoursSnapshot().view3d).
        snapshot() {
            const map = survolMap?.map;
            const olMap = deps.getMap();
            return {
                active,
                loaded: Boolean(window.maplibregl),
                basemap: data || active ? resolvedBasemap() : null,
                stops: data?.stops.length ?? 0,
                labels: data?.stops.map((s) => s.label) ?? [],
                trailPoints: data?.trail.points.length ?? 0,
                elevations: Boolean(data?.elevations),
                terrain: Boolean(map?.getTerrain()),
                camera: map ? { center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() } : null,
                canvas: map ? { width: map.getCanvas().width, height: map.getCanvas().height } : null,
                olVisibleLayers: olMap ? olMap.getLayers().getArray().filter((l) => l.getVisible()).length : null,
                olActiveInteractions: olMap ? olMap.getInteractions().getArray().filter((i) => i.getActive()).length : null,
                hostFirst: Boolean(host && host.parentElement?.firstElementChild === host),
                error,
            };
        },
    };
}
