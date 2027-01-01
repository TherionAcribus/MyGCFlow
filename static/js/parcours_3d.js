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
    allStopsInFrance, countedVerdictStops, elevationQuery, elevationTable, stopMarkers, timelineSource,
    timelineTrail, trailProgressAt, unwrapAntimeridian,
} from './survol3d_route.mjs';
import {
    applyLookToPose, buildCameraTrack, cameraSmoothingOptions, cappedMinimum, createFollowCamera, keyPoses, lightingAt, pitchCeiling, posePitchCeiling, terrainProbe,
} from './survol3d_camera.mjs';
import { PREPARE_MODES, preparationMemorable, prepareModeOf, preparePoses } from './survol3d_prepare.mjs';
import {
    AMBIANCE_KEYS, CAMERA_KEYS, CAMERA_PRESETS, CAMERA_SETTING_DEFAULTS, cameraPresetOf,
} from './survol3d_presets.mjs';
import { createQualityAdapter } from './survol3d_quality.mjs';
import { isEstimatedLeg, legCut, reachedIndex, stateAt as timelineStateAt } from './parcours_timeline.mjs';
import { trailColorFor } from './parcours_style.mjs';
import { thumbParts } from './survol3d_thumbs.mjs';
import { showToast } from './notifications.js';
import { makeDebouncedSettingsSaver } from './settings_api.mjs';

const ELEVATION_CHUNK = 20000;
// Retenue de la lecture quand une zone de la vue est vide : freinage doux
// (constante de temps), jamais plus de MAX_HOLD_S d'affilée.
const MAX_HOLD_S = 3;
const RATE_TAU_S = 0.18;
// Nouvel essai d'une tuile en erreur à la capture : au plus une retentative
// par tuile et par TILE_RETRY_MS, pour ne pas re-temporiser chaque image
// sur une absence chronique.
const TILE_RETRY_MS = 20_000;
// Attente du repos de la carte à chaque passe de la barrière tuiles de la
// capture, et budget total d'une image : au-delà, l'enregistrement est
// abandonné plutôt que de filmer des zones vides. Le budget couvre deux
// essais espacés de TILE_RETRY_MS — une panne courte a le temps de passer.
const CAPTURE_IDLE_MS = 15_000;
const CAPTURE_TILE_BUDGET_MS = 45_000;
// Retour visuel de l'ouverture de la vue 3D (lot 8C.2) : les commandes
// portent un spinner dès le déclenchement, et l'indication flottante posée
// sur la carte n'apparaît que si le chargement dépasse cette courte
// fenêtre — une machine rapide ne la voit jamais (pas de flash).
const OPENING_HINT_DELAY_MS = 500;
// L'indication vit jusqu'au premier rendu stable de la carte (tuiles et
// relief de la vue d'ensemble arrivés), au plus ce plafond : une tuile
// indisponible ne doit pas la figer, le chargement continue sans elle.
const OPENING_IDLE_CAP_MS = 15_000;
// Le style est posé inline à la construction : dix secondes sans
// `style.load` signifient une initialisation MapLibre fautive ou figée, pas
// un chargement de tuiles lent (les tuiles ne conditionnent pas cet
// événement). L'ouverture est alors refermée au lieu de rester occupée.
const OPENING_STYLE_TIMEOUT_MS = 10_000;
const OPENING_TIMEOUT_CODE = 'parcours3d-opening-timeout';
// Pilule « Chargement de la carte… » de la lecture ralentie : assez tardive
// pour ne pas clignoter sur un simple hoquet de tuiles, assez tôt pour
// expliquer le freinage avant que l'utilisateur n'incrimine sa machine.
const STALL_HINT_DELAY_MS = 500;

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
    smoothness: { id: 'p3dSmoothness', kind: 'select' },
    prepare: { id: 'p3dPrepare', kind: 'select' },
    hold_tiles: { id: 'p3dHoldTiles', kind: 'check' },
    globe: { id: 'p3dGlobe', kind: 'check' },
});

const el = (id) => document.getElementById(id);

// Clés artistiques conservées par parcours (surcharges éparses du parcours
// ouvert, défaut = la préférence globale) — même liste que SURVOL3D_ARTISTIC
// de settings_manager.py. `enabled`, `prepare` et `hold_tiles` — bascule de
// vue et performance de l'aperçu — restent des préférences techniques
// globales, écrites dans la préférence même quand un parcours est ouvert.
const ARTISTIC_KEYS = Object.freeze(['basemap', 'terrain', 'exaggeration', 'hillshade', 'sky',
    'lighting', 'pitch', 'zoom', 'auto_zoom', 'orientation', 'smoothness', 'globe']);

// deps : { getMap() (carte OpenLayers), getState() → { timeline, ordered,
// msPerQuantum }, getStyle() (points.parcours_style normalisé),
// saveSettings(patch), isRecording(), parcoursSelected(),
// saveParcoursSurvol3d(patch), t }
export function createParcours3d(deps) {
    let active = false;
    let entering = null;
    // Ouverture en cours (lot 8C.2) : vrai du déclenchement à la fin
    // d'enter(), succès ou échec — les commandes portent alors un spinner
    // et aria-busy (syncButton). `openingSeq` invalide le minuteur de
    // l'indication flottante et l'attente du premier rendu stable quand
    // l'ouverture se referme ou qu'une nouvelle commence.
    let opening = false;
    let openingHintTimer = null;
    let openingSeq = 0;
    let survolMap = null;
    let host = null;
    let restoreOl = null;
    let data = null;           // { timeline, trail, source, stops }
    let overview = null;
    let error = null;
    let dataRevision = 0;
    // Lecture : caméra (trajectoire calculée d'avance), état affiché.
    let camera = null;
    let terrainCeiling = null;
    let terrainToken = 0;
    let terrainPending = Promise.resolve();
    // Dernière erreur de la sonde du relief derrière la caméra : la
    // trajectoire reste calculée, mais sans le plafond qui la protège.
    let terrainProbeError = null;
    let lastFrame = null;           // { q, leadMs, msPerDay } de la dernière pose
    let progressShown = -1;
    let headShown = null;
    let reachedShown = -1;
    let currentShown = -1;
    let stopsPlaying = false;
    let dimReachedShown = -1;
    let dimDayShown = -2;
    let dimRuleShown = '';
    let lastLightQ = -Infinity;
    let lastLightReal = false;
    let lastLightClock = null;       // relevé e2e : heure du soleil, null sans météo
    // Ralentissement de l'aperçu (zones vides) et préparation de la carte.
    let rate = 1;
    let holdFor = 0;
    let heldSeconds = 0;
    // Pilule de ralentissement : début de la période réellement freinée,
    // puis état visible — refermée dès que les tuiles ont rattrapé la
    // lecture, que la lecture se met en pause ou que la vue se ferme.
    let stallSince = 0;
    let stallShown = false;
    let preparing = false;
    let preparedKey = null;
    let preparation = null;
    // Version des entrées de la préparation : elle ne sert qu'à repérer un
    // changement PENDANT la répétition (un aller-retour revenu à la même clé
    // a pu faire manquer des poses sous la projection ou la taille finale).
    let prepareInputsVersion = 0;
    function bumpDataRevision() {
        dataRevision++;
        prepareInputsVersion++;
    }
    // Dernière retentative par tuile en erreur (`source/z/x/y` → timestamp),
    // cf. captureReady.
    const tileRetries = new Map();
    // Ombrage facultatif absent à la capture : averti une fois par minute,
    // pas à chaque image d'une même exportation. La panne, elle, n'est
    // payée qu'une fois : après l'attente de grâce de la première image,
    // les suivantes ne l'attendent plus — sans quoi une panne durable
    // ajouterait cinq secondes à CHAQUE image de la vidéo. Le drapeau se
    // réinitialise de lui-même quand les tuiles reviennent (la prochaine
    // panne repaiera alors l'attente) ou quand l'ombrage est coupé.
    let hillshadeCaptureWarningAt = 0;
    let hillshadeUnavailable = false;
    // Regard libre pendant la lecture : écart de direction/inclinaison
    // choisi par glisser, appliqué par-dessus la pose guidée à chaque image —
    // sans mémorisation, jumpTo l'effacerait à l'image suivante. Réaligné au
    // double-clic. Conservé d'une lecture à l'autre dans la même vue et
    // appliqué à la capture : la vidéo reproduit ce que l'aperçu montrait
    // (le geste, lui, reste coupé pendant l'enregistrement).
    let look = { bearing: 0, pitch: 0 };
    // Écart réellement appliqué à la dernière pose (null si pose guidée
    // pure) : relevé de test — la vidéo honore-t-elle le regard ?
    let lookFrame = null;
    // Relevé du plafond temps réel du regard libre (dernière pose) : mesure
    // de test — le relief rendu répond-il derrière la caméra ?
    let lookGuard = null;
    let lastFrameAt = 0;
    let lookDrag = null;         // { pointerId, x, y } pendant le glisser
    let lookObserver = null;

    // Réglages 3D : miroir local, seule vérité du module. Le cache global
    // `window.userSettings` est REMPLACÉ à chaque réponse d'enregistrement
    // par l'état que le serveur avait au moment de la requête — or les
    // écritures sont temporisées (500 ms) et en file : une modification
    // récente est masquée par la réponse d'une écriture plus ancienne tant
    // que la sienne n'a pas répondu. La reconstruction de la caméra
    // (regroupée à 200 ms) lisait alors une inclinaison périmée — figée
    // ensuite, rien ne la relançant (constat 2026-12-20 : inclinaison
    // restée à 30° après 30 → 0). Seul ce module écrit `survol3d`, et
    // toujours le bloc complet : le miroir ne peut pas rater une clé.
    let mirror = null;
    // Surcharges artistiques du parcours ouvert (éparses, décodées du
    // parcours par parcours_data.js) : posées sur la préférence globale,
    // qui sert de défaut. Réécrites à l'ouverture d'un parcours.
    let parcoursOverrides = {};
    const globalSettings = () => {
        if (!mirror) mirror = { ...(window.userSettings?.survol3d || {}) };
        return { ...mirror };
    };
    const settings = () => ({ ...globalSettings(), ...parcoursOverrides });
    const exaggeration = () => (settings().terrain ? Number(settings().exaggeration) || 1 : 0);

    // « Automatique » : photos aériennes IGN si toutes les étapes comptées
    // de pays connu sont en France, Stadia Outdoors sinon — une étape Lab
    // sans pays empruntable ne fait pas tomber le verdict (allStopsInFrance).
    function resolvedBasemap() {
        const wanted = settings().basemap || 'auto';
        if (wanted !== 'auto') return wanted;
        return allStopsInFrance(data?.timeline?.stops) ? 'ignOrtho' : 'stadiaOutdoors';
    }

    function currentBasemapDef() {
        return basemapDef(resolvedBasemap(), { stadiaKey: (window.userSettings?.stadia_api_key || '').trim() });
    }

    // Clé du fond réellement posé sur la carte : « automatique » dépend des
    // étapes, le verdict est réévalué à chaque rechargement des données —
    // un changement de parcours sans quitter la vue 3D ne repasse pas par
    // le sélecteur, qui était le seul à appliquer le fond. L'URL entre dans
    // la signature : une clé Stadia corrigée change les tuiles demandées
    // sans changer l'identifiant du fond.
    let basemapShown = null;
    function basemapSignature() {
        const def = currentBasemapDef();
        return JSON.stringify({ id: resolvedBasemap(), url: def.url, maxzoom: def.maxzoom });
    }
    function syncBasemap() {
        if (!survolMap) return;
        const signature = basemapSignature();
        if (signature === basemapShown) return;
        basemapShown = signature;
        survolMap.setBasemap(currentBasemapDef());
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

    // Un lot de points. Le serveur refuse une requête couvrant plus de 400
    // tuiles de relief (`too-many-tiles` — long voyage) : le lot est alors
    // recoupé en deux moitiés contiguës, donc d'étendue moindre — la
    // division aboutit toujours (400 points couvrent au plus 400 tuiles)
    // plutôt que de perdre toutes les altitudes du parcours.
    async function fetchElevationChunk(points) {
        const response = await fetch('/api/parcours/elevation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ points }),
        });
        const body = await response.json().catch(() => null);
        if (response.ok && Array.isArray(body?.elevations)) return body.elevations;
        if (body?.error === 'too-many-tiles' && points.length > 1) {
            const mid = points.length >> 1;
            // Recoupe séquentielle : une étendue excessive ne doit pas se
            // transformer en essaim non borné de requêtes concurrentes.
            const left = await fetchElevationChunk(points.slice(0, mid));
            const right = await fetchElevationChunk(points.slice(mid));
            return [...left, ...right];
        }
        throw new Error(body?.message || response.status);
    }

    // Altitudes au point près, gardées au niveau du module (elles survivent
    // aux sorties de la vue et aux reconstructions). La sonde du relief y
    // puise des dizaines de milliers de points et la moindre reconstruction
    // la relançait en entier — rafales de curseurs, arrivée des altitudes,
    // exagération, simple réouverture de la vue — alors que l'altitude d'un
    // point ne change jamais. Clé : la maille d'environ 11 m (1e-4°), bien
    // plus fine que le pixel Terrarium de ~30 m au zoom 12 servi par le
    // serveur — aucune altitude n'y est perdue. Seules les valeurs connues
    // sont gardées : une tuile absente peut arriver plus tard. Les points
    // d'une même fournée qui tombent dans la même maille (la sonde en
    // superpose beaucoup, poses voisines oblige) ne partent qu'une fois.
    const ELEVATION_CACHE_MAX = 100000;
    const elevationCache = new Map();   // "lon,lat" en mailles 1e-4° → mètres
    const elevationInflight = new Map();  // même clé → promesse de la valeur en cours de demande
    const elevationKey = (lon, lat) => `${Math.round(lon * 1e4)},${Math.round(lat * 1e4)}`;

    async function fetchElevations(points) {
        // La chronologie du survol est déroulée au méridien 180 (longitudes
        // continues, parfois au-delà de ±180) ; le serveur valide ±180 —
        // re-normalisation à l'envoi, l'altitude au sol ne change pas.
        const wrap = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
        const normalized = points.map((p) => (p[0] >= -180 && p[0] <= 180 ? p : [wrap(p[0]), p[1]]));
        const values = new Array(normalized.length);
        const missing = new Map();      // clé de maille → { pt, targets }
        normalized.forEach((p, i) => {
            const key = elevationKey(p[0], p[1]);
            const hit = elevationCache.get(key);
            if (Number.isFinite(hit)) { values[i] = hit; return; }
            let entry = missing.get(key);
            if (!entry) { entry = { pt: p, targets: [] }; missing.set(key, entry); }
            entry.targets.push(i);
        });
        if (!missing.size) return values;
        // Mailles ni en cache ni déjà demandées : une sonde abandonnée en
        // plein vol (sortie de la vue, reconstruction) laisse ses requêtes
        // courir — la suivante attendrait le même serveur pour les mêmes
        // points. Chaque maille ne part donc qu'une fois, en un lot ; les
        // demandes concurrentes partagent la promesse.
        const toFetch = [];
        for (const [key, entry] of missing) {
            if (!elevationInflight.has(key)) toFetch.push([key, entry.pt]);
        }
        if (toFetch.length) {
            const pts = toFetch.map(([, pt]) => pt);
            const batch = {
                promise: null,
                index: new Map(toFetch.map(([key], k) => [key, k])),
            };
            batch.promise = (async () => {
                const fetched = new Array(pts.length);
                for (let i = 0; i < pts.length; i += ELEVATION_CHUNK) {
                    const part = await fetchElevationChunk(pts.slice(i, i + ELEVATION_CHUNK));
                    for (let j = 0; j < part.length; j++) {
                        fetched[i + j] = part[j];
                        // Cache progressif : un échec d'un morceau tardif ne
                        // perd pas les altitudes déjà revenues.
                        if (Number.isFinite(part[j])) {
                            if (elevationCache.size >= ELEVATION_CACHE_MAX) elevationCache.delete(elevationCache.keys().next().value);
                            elevationCache.set(toFetch[i + j][0], part[j]);
                        }
                    }
                }
                return fetched;
            })();
            batch.promise.catch(() => {});   // une sonde abandonnée ne crie pas au rejet
            toFetch.forEach(([key]) => elevationInflight.set(key, batch));
            batch.promise.then(() => toFetch.forEach(([key]) => elevationInflight.delete(key)),
                () => toFetch.forEach(([key]) => elevationInflight.delete(key)));
        }
        // Distribution : une seule promesse et une seule fermeture par lot,
        // partagées par toutes ses mailles — au lieu d'une promesse et de
        // plusieurs objets/fermetures par maille.
        const byBatch = new Map();
        for (const entry of missing.values()) {
            entry.key = elevationKey(entry.pt[0], entry.pt[1]);
            entry.batch = elevationInflight.get(entry.key);
            if (!entry.batch) continue;
            let group = byBatch.get(entry.batch);
            if (!group) byBatch.set(entry.batch, group = []);
            group.push(entry);
        }
        await Promise.all([...byBatch].map(async ([batch, entries]) => {
            const fetched = await batch.promise;
            for (const entry of entries) {
                const v = fetched[batch.index.get(entry.key)];
                for (const target of entry.targets) values[target] = v;
                delete entry.key;
                delete entry.batch;
            }
        }));
        return values;
    }

    // Chargement en cours des altitudes du trait. La trajectoire de la
    // caméra en dépend — altitude du sol sous la tête (au niveau de la mer
    // sans elles) et plafond d'inclinaison, dont la sonde ne peut même pas
    // avoir commencé : attendre `terrainPending` n'y suffit pas. La
    // préparation et la capture l'attendent donc — sinon les premières
    // images seraient filmées sans elles, puis altitude et inclinaison
    // sauteraient à leur arrivée, en cours de lecture ou de vidéo. Résout
    // dans tous les cas, échec compris : le mode dégradé filme quand même.
    let elevationsPending = Promise.resolve();

    // Densité adaptative de l'aperçu : mesurée sur la lecture réelle,
    // gardée en mémoire de session (les arrêts et réouvertures de la vue ne
    // repartent pas en saccades). Rien de persisté : c'est la machine qui
    // décide, pas l'utilisateur — une valeur enregistrée pourrait rester
    // fausse durablement. Pas d'observation en enregistrement : la capture
    // pose chaque image et impose sa propre densité.
    let qualityAdapter = null;
    let qualityScreen = 0;
    let qualityFrameAt = 0;
    let qualityPrevQ = null;
    function quality() {
        const screen = window.devicePixelRatio || 1;
        if (!qualityAdapter || qualityScreen !== screen) {
            qualityAdapter = createQualityAdapter({ screen });
            qualityScreen = screen;
        }
        return qualityAdapter;
    }
    function observeQuality(recording, continuous = true) {
        if (!survolMap || recording) { qualityFrameAt = 0; qualityPrevQ = null; return; }
        const now = performance.now();
        // Pause, arrêt sur image ou retour arrière : l'intervalle ne dit rien
        // de la machine. L'horloge est réarmée sans alimenter la mesure.
        if (!continuous) {
            qualityFrameAt = now;
            return;
        }
        if (qualityFrameAt) {
            const adapter = quality();
            adapter.observe(now - qualityFrameAt, now);
            const map = survolMap.map;
            if (Math.abs(map.getPixelRatio() - adapter.ratio()) > 1e-3) map.setPixelRatio(adapter.ratio());
        }
        qualityFrameAt = now;
    }

    // Part des options de points dont dépendent les étapes 3D. `options.point`
    // est un objet mutable (le jeu d'icônes, sa taille et sa méta sprite y sont
    // modifiés en place) : comparer son identité raterait un changement de
    // thème pendant le préchargement d'ouverture. Les clés de la méta sont
    // triées pour une comparaison stable.
    function pointSignature(point) {
        const sprite = point?.sprite || null;
        const entries = sprite?.map ? Object.keys(sprite.map).sort().map((key) => {
            const rect = sprite.map[key] || {};
            return [key, rect.x, rect.y, rect.w, rect.h];
        }) : null;
        // Points vectoriels : forme, remplissage et contour du thème.
        return JSON.stringify({
            mode: point?.mode || null,
            shape: point?.shape || null,
            center: point?.center ? [point.center.mode, point.center.color, point.center.size] : null,
            border: point?.border ? [point.border.mode, point.border.color, point.border.size] : null,
            iconSet: point?.iconSet || null,
            iconSize: point?.iconSize || null,
            sprite: sprite ? { url: sprite.url || null, url2x: sprite.url2x || null, map: entries } : null,
        });
    }

    function makeData(timeline, ordered, msPerQuantum) {
        // Chronologie déroulée au méridien 180 (copie — la page garde la
        // sienne) : trait, tête, caméra et rendu restent continus au lieu de
        // faire le tour du monde.
        const unwrapped = unwrapAntimeridian(timeline);
        const style = deps.getStyle();
        const point = deps.getPoint?.();
        return {
            timeline: unwrapped,
            trail: timelineTrail(unwrapped),
            stops: stopMarkers(unwrapped, ordered, style, point, deps.getGcColors?.()),
            inputStyle: style,
            inputPoint: pointSignature(point),
            source: timelineSource(unwrapped, { msPerQuantum }),
            elevations: null,
            elevationLoad: null,
            elevationError: null,
            elevationStats: null,
        };
    }

    // Altitudes du trait en tâche de fond : la carte s'affiche sans elles,
    // la vue d'ensemble les prend à leur arrivée. Une seule requête par jeu
    // de données — le préchargement d'ouverture et le rafraîchissement qui
    // suit partagent celui-ci au lieu de repartir de zéro.
    function startElevations(target) {
        if (!target) return Promise.resolve();
        if (target.elevations) return Promise.resolve();
        if (target.elevationLoad) return target.elevationLoad;
        const loading = (async () => {
            try {
                const values = await fetchElevations(elevationQuery(target.timeline));
                const table = elevationTable(target.timeline, values);
                if (data !== target) return;
                prepareInputsVersion++;
                target.elevationStats = {
                    total: Array.isArray(values) ? values.length : 0,
                    unknown: Array.isArray(values) ? values.filter((v) => !Number.isFinite(v)).length : 0,
                };
                target.elevations = table;
                target.source = timelineSource(target.timeline, { msPerQuantum: target.source.msPerQuantum, elevations: table });
                computeOverview();
                rebuildCamera();
                if (!lastFrame) showOverview();
            } catch (err) {
                target.elevationError = err.message || String(err);
                error = `altitudes : ${target.elevationError}`;
            }
        })();
        target.elevationLoad = loading;
        return loading;
    }

    // (Re)lit la chronologie de la page, en réutilisant le préchargement de
    // l'ouverture si l'état n'a pas changé entre-temps.
    async function refreshData() {
        const { timeline, ordered, msPerQuantum } = deps.getState();
        if (!timeline?.stops?.length) {
            bumpDataRevision();
            data = null;
            elevationsPending = Promise.resolve();
            applyData();
            return;
        }
        const ms = msPerQuantum || 100;
        const warm = refreshDataWarm;
        refreshDataWarm = null;
        const reuse = warm && data && warm.timeline === timeline && warm.ordered === ordered && warm.ms === ms
            && data.inputStyle === deps.getStyle() && data.inputPoint === pointSignature(deps.getPoint?.());
        if (!reuse) {
            bumpDataRevision();
            data = makeData(timeline, ordered, ms);
            applyData();
        }
        elevationsPending = startElevations(data);
        await elevationsPending;
    }

    // État préchargé pour l'ouverture en cours — réutilisé une seule fois.
    let refreshDataWarm = null;

    // Position d'une fraction de distance d'un trajet dans la part du trait
    // mesurée par `line-progress` (longueur Web Mercator). Le cumul réel du
    // trajet (`legCut`) donne le sommet et sa fraction locale ; seule cette
    // interpolation locale est faite dans la métrique du rendu, comme en 2D.
    function trailFractionAtLeg(legIndex, f) {
        const { trail, timeline } = data;
        if (!(trail.total > 0)) return 0;
        const i0 = trail.legStart[legIndex] ?? 0;
        const i1 = trail.legStart[legIndex + 1] ?? trail.points.length - 1;
        if (f <= 0) return trail.merc[i0] / trail.total;
        if (f >= 1) return trail.merc[i1] / trail.total;
        const width = i1 - i0;
        if (width <= 0) return trail.merc[i0] / trail.total;
        const cut = legCut(timeline.legs[legIndex], f);
        const local = Math.min(width - 1, Math.max(0, cut.index));
        const index = i0 + local;
        const next = Math.min(index + 1, i1);
        const a = trail.merc[index];
        const b = trail.merc[next];
        return (a + (b - a) * (next === index ? 0 : cut.f)) / trail.total;
    }

    // Couleurs du trait (journée, mode, température — thème) : [{ at, color }]
    // aux débuts des trajets, en part du trait (longueur Web Mercator, celle
    // de `line-progress`). En mode température, aux débuts de leurs tronçons
    // de cinq kilomètres — mêmes tonalités que la 2D, tronçons consécutifs de
    // même couleur fusionnés pour borner l'expression du dégradé.
    function trailStops() {
        if (!data?.trail.total) return null;
        const style = deps.getStyle();
        if (style.trail_color_by === 'single') return null;
        if (style.trail_color_by !== 'temperature') {
            return data.timeline.legs.map((_, k) => ({
                at: data.trail.merc[data.trail.legStart[k]] / data.trail.total,
                color: deps.legColor?.(k) || trailColor(),
            }));
        }
        const stops = [];
        const push = (at, color) => {
            if (stops.length && stops[stops.length - 1].color === color) return;
            stops.push({ at, color });
        };
        data.timeline.legs.forEach((_, k) => {
            const tones = deps.legTones?.(k);
            if (!tones?.length) {
                push(data.trail.merc[data.trail.legStart[k]] / data.trail.total, deps.legColor?.(k) || trailColor());
                return;
            }
            tones.forEach((tone, i) => {
                push(trailFractionAtLeg(k, i / tones.length), trailColorFor(style, 0, tone));
            });
        });
        return stops;
    }

    // Trajets estimés en pointillés différenciés (lot 5) — réglage de
    // lecture `estimated_dashed`, comme la 2D : les segments du trait
    // parcouru sans chemin réel (interpolation droite) sont évidés du trait
    // plein et repeints en pointillés par une géométrie propre, découpée à
    // la progression (MapLibre ignore les dégradés sur les pointillés).
    // Mémoïsée sur la chronologie et le style — les couleurs par journée
    // ou mode en dépendent.
    let estCache = null;
    let estState = null;
    function estimatedLegs() {
        if (!data?.trail.total || deps.getPlayback?.().estimated_dashed !== true) return null;
        if (estCache && estCache.data === data && estCache.style === styleShown && estCache.stops === trailStopsShown) return estCache.legs;
        // Même réduite à un seuil après fusion, une liste calculée veut dire
        // que la couleur dépend du trajet (journée, mode, température).
        const multi = !!trailStopsShown?.length;
        const legs = [];
        data.timeline.legs.forEach((leg, k) => {
            if (!isEstimatedLeg(leg)) return;
            const i0 = data.trail.legStart[k];
            const i1 = data.trail.legStart[k + 1] ?? data.trail.points.length - 1;
            if (i1 <= i0 || !(data.trail.total > 0)) return;
            legs.push({
                i0, i1,
                at: data.trail.merc[i0] / data.trail.total,
                end: data.trail.merc[i1] / data.trail.total,
                color: multi ? (deps.legColor?.(k) || trailColor()) : trailColor(),
            });
        });
        estCache = { data, style: styleShown, stops: trailStopsShown, legs: legs.length ? legs : null };
        return estCache.legs;
    }

    // Portion parcourue du segment `leg` à la fraction `f` (0..1) de sa
    // longueur — les points du trait, élagués au dernier point intermédiaire.
    function estimatedFeature(leg, f) {
        const { points, merc } = data.trail;
        const target = merc[leg.i0] + (merc[leg.i1] - merc[leg.i0]) * f;
        const coords = [points[leg.i0]];
        for (let i = leg.i0; i < leg.i1; i++) {
            if (merc[i + 1] < target) {
                coords.push(points[i + 1]);
                continue;
            }
            const span = merc[i + 1] - merc[i];
            const g = span > 0 ? (target - merc[i]) / span : 1;
            coords.push(g >= 1
                ? points[i + 1]
                : [points[i][0] + (points[i + 1][0] - points[i][0]) * g, points[i][1] + (points[i + 1][1] - points[i][1]) * g]);
            break;
        }
        return { type: 'Feature', properties: { color: leg.color }, geometry: { type: 'LineString', coordinates: coords } };
    }

    // À chaque image : les segments terminés sont construits une fois et
    // conservés ; seul le segment en cours est redécoupé. Un retour arrière
    // tronque la géométrie, un changement de style ou de données la réinitialise.
    function syncEstimated(progress) {
        const legs = estimatedLegs();
        if (!legs) {
            if (estState !== null) {
                estState = null;
                survolMap.setEstimatedSpans(null);
                survolMap.setEstimatedDone([]);
            }
            return;
        }
        if (estState === null) {
            estState = { features: [], full: [], completeCount: 0, activeIndex: null, activeKey: '' };
            survolMap.setEstimatedSpans(legs.map((l) => [l.at, l.end]));
        }
        const state = estState;
        let complete = 0;
        while (complete < legs.length && progress >= legs[complete].end) complete++;

        let changed = false;
        if (complete < state.completeCount) {
            state.completeCount = complete;
            state.features.length = complete;
            state.activeIndex = null;
            state.activeKey = '';
            changed = true;
        }
        while (state.completeCount < complete) {
            const i = state.completeCount;
            const full = state.full[i] || (state.full[i] = estimatedFeature(legs[i], 1));
            if (state.activeIndex === i && state.features.length === i + 1) state.features[i] = full;
            else {
                state.features.length = i;
                state.features.push(full);
            }
            state.completeCount++;
            changed = true;
        }
        if (state.activeIndex !== null && state.activeIndex < complete) {
            state.activeIndex = null;
            state.activeKey = '';
        }

        const active = complete < legs.length && progress > legs[complete].at ? legs[complete] : null;
        if (active) {
            const f = (progress - active.at) / (active.end - active.at);
            const key = `${complete}:${f >= 1 ? 1 : f.toFixed(4)}`;
            if (state.activeKey !== key) {
                state.features.length = state.completeCount;
                state.features.push(estimatedFeature(active, f));
                state.activeIndex = complete;
                state.activeKey = key;
                changed = true;
            }
        } else if (state.activeIndex !== null) {
            state.features.length = state.completeCount;
            state.activeIndex = null;
            state.activeKey = '';
            changed = true;
        }
        if (changed) survolMap.setEstimatedDone(state.features);
    }

    // Épaisseur, opacité et taille reprises du style (lot 5) — les couleurs
    // et numéros le sont depuis l'origine.
    function applyAppearance() {
        if (!survolMap) return;
        const style = deps.getStyle();
        survolMap.setAppearance({
            width: style.trail_width, opacity: style.trail_opacity, stopSize: style.size,
            plan: style.plan_line,
        });
    }

    // Étapes et trait aux couleurs du style courant.
    let styleShown = null;
    let trailStopsShown = null;
    function refreshStyle() {
        styleShown = deps.getStyle();
        if (!data || !survolMap) return;
        applyAppearance();
        data.stops = stopMarkers(data.timeline, deps.getState().ordered, styleShown, deps.getPoint?.(), deps.getGcColors?.());
        survolMap.setStops(data.stops);
        reachedShown = -1;
        currentShown = -1;
        estState = null;
        trailStopsShown = trailStops();
        survolMap.setTrailStops(trailStopsShown);
        survolMap.setTrail(data.trail.points, trailColor());
        survolMap.setProgress(Math.max(0, progressShown));
    }

    function applyData() {
        if (!survolMap) return;
        syncBasemap();
        // Le verdict « automatique » dépend des étapes : l'indication sous
        // la galerie suit les mêmes données que le fond posé — rechargement
        // des données, changement de parcours sans quitter la vue.
        syncBasemapAutoInfo();
        styleShown = deps.getStyle();
        applyAppearance();
        trailStopsShown = trailStops();
        survolMap.setTrailStops(trailStopsShown);
        survolMap.setTrail(data?.trail.points || [], trailColor());
        survolMap.setStops(data?.stops || []);
        computeOverview();
        rebuildCamera();
        rest();
    }

    // --- Caméra et lecture --------------------------------------------------------

    function cameraOptions() {
        const values = settings();
        const canvas = survolMap?.map.getCanvas();
        // Pas de repli falsy (`Number(v) || défaut`) : 0 est une inclinaison
        // légitime (vue zénithale), il serait remplacé par 62°.
        const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
        return {
            pitch: num(values.pitch, 62),
            zoom: num(values.zoom, 15.5),
            autoZoom: values.auto_zoom !== false,
            orientation: values.orientation === 'north' ? 'north' : 'follow',
            // Lissage de la trajectoire de caméra (réglage avancé) : trois
            // niveaux, l'équilibre historique au centre.
            ...cameraSmoothingOptions(values.smoothness),
            exaggeration: exaggeration(),
            viewPx: Math.round(canvas?.clientWidth || 1200),
            viewH: Math.round(canvas?.clientHeight || 800),
        };
    }

    // Réglages dont dépend le plafond d'inclinaison (tout sauf l'inclinaison).
    function terrainKey() {
        const { pitch, ...rest } = cameraOptions();
        // Altitudes comprises : sans elles le plafond n'est pas calculable, il
        // doit l'être à leur arrivée.
        return JSON.stringify({ ...rest, ms: data?.source.msPerQuantum, n: data?.trail.points.length, rev: dataRevision, elev: Boolean(data?.elevations) });
    }

    function fullCameraOptions() {
        const opts = cameraOptions();
        if (terrainCeiling?.key === terrainKey() && terrainCeiling.values) opts.pitchCeiling = terrainCeiling.values;
        return opts;
    }

    // Trajectoire de la caméra recalculée ; le plafond d'inclinaison imposé
    // par le relief suit en tâche de fond (`terrainPending`, attendu avant la
    // lecture et la préparation).
    function rebuildCamera() {
        if (!data || !survolMap) { camera = null; return; }
        camera = createFollowCamera(data.source, fullCameraOptions());
        terrainPending = refreshTerrainCeiling();
        reposeLast();
    }

    // Rafale d'événements input d'un curseur : la reconstruction — et sa
    // sonde du relief, des milliers de points dont les altitudes sont
    // redemandées au serveur — n'en fait qu'une, en fin de rafale. La
    // trajectoire n'est requise qu'à la lecture : le délai est invisible.
    let rebuildTimer = null;
    function rebuildCameraSoon() {
        clearTimeout(rebuildTimer);
        rebuildTimer = setTimeout(() => {
            rebuildTimer = null;
            if (survolMap) rebuildCamera();
        }, 200);
    }

    // En vallée, la caméra (derrière le point visé) peut tomber dans le
    // relief : on lit le sol derrière chaque pose et on la redresse là où il
    // le faut (docs/notes/survol-3d.md, « Montagne »).
    async function refreshTerrainCeiling() {
        const key = terrainKey();
        if (terrainCeiling?.key === key) return;
        const token = ++terrainToken;
        terrainProbeError = null;
        let values = null;
        let probeError = null;
        if (exaggeration() > 0 && data?.elevations) {
            try {
                const track = buildCameraTrack(data.source, cameraOptions());
                const probe = terrainProbe(track, { viewH: cameraOptions().viewH });
                values = pitchCeiling(track, probe, await fetchElevations(probe.points));
            } catch (err) {
                probeError = err.message || String(err);
            }
        }
        if (token !== terrainToken || !data) return;
        // Seule la sonde encore courante décide du diagnostic : l'échec
        // tardif d'une sonde remplacée ne doit pas survivre à sa remplaçante.
        terrainProbeError = probeError;
        if (probeError) error = `relief derrière la caméra : ${probeError}`;
        const pitch = cameraOptions().pitch;
        terrainCeiling = {
            key, values,
            lowered: values ? values.filter((v) => v < pitch - 0.5).length / values.length : 0,
            minPitch: values ? cappedMinimum(pitch, values) : pitch,
        };
        prepareInputsVersion++;
        camera = createFollowCamera(data.source, fullCameraOptions());
        reposeLast();
    }

    // Caméra reposée HORS du rendu d'OpenLayers (plafond du relief arrivé,
    // trajectoire refaite, préparation finie) : les calques 2D (géocacheur,
    // fiches, photos), projetés avec l'ancienne pose, sont redessinés —
    // sinon, en pause, ils restaient décalés de la carte 3D. Le compteur
    // sert à la capture : une pose reposée pendant l'attente des tuiles
    // impose un rendu synchrone d'OpenLayers avant la composition.
    let reposeCount = 0;
    function reposeLast() {
        if (!lastFrame) return;
        reposeCount++;
        frame(lastFrame.q, lastFrame.leadMs, lastFrame.msPerDay);
        deps.getMap()?.render();
    }

    // Rythme de la page changé (vitesse, durée imposée, musique) : la
    // trajectoire est en secondes, refaite sur la nouvelle durée d'un quantum.
    function ensureRhythm(msPerDay) {
        const ms = Number(msPerDay);
        if (!data || !(ms > 0) || Math.abs(ms - data.source.msPerQuantum) <= data.source.msPerQuantum * 0.005) return;
        prepareInputsVersion++;
        data.source = timelineSource(data.timeline, { msPerQuantum: ms, elevations: data.elevations });
        camera = createFollowCamera(data.source, fullCameraOptions());
        terrainPending = refreshTerrainCeiling();
    }

    // Image de la lecture à la position `q` (quanta fractionnaires) : caméra,
    // trait parcouru, tête, étapes atteintes, éclairage. Appelée par le
    // crochet `camera` du moteur de la page, en lecture comme après un saut ;
    // `leadMs` : une image d'avance en capture image par image.
    function frame(q, leadMs = 0, msPerDay = null) {
        if (!active || !data || !survolMap) return false;
        // L'aperçu ralenti n'est jamais enregistré ; si l'utilisateur lance
        // la capture alors que la pilule vient d'être visible, elle disparaît
        // avant la composition des images (le repli html2canvas l'ignore
        // également explicitement).
        if (deps.isRecording?.()) hideStallHint();
        ensureRhythm(msPerDay);
        // Style du thème remplacé (onglet Style, thème chargé) : la lecture 2D
        // le relit à chaque image ; la 3D aussi (objet normalisé mémoïsé par
        // identité, cf. stopStyle).
        if (deps.getStyle() !== styleShown) refreshStyle();
        if (!camera) camera = createFollowCamera(data.source, fullCameraOptions());
        if (!stopsPlaying) {
            // Fidélité 2D (lot 5) : en lecture, les étapes futures sont
            // invisibles sauf aperçu activé, les passées atténuables.
            survolMap.setStopsPlayback(true, deps.getStyle().play_preview);
            stopsPlaying = true;
        }
        lastFrame = { q, leadMs, msPerDay };
        const k = data.source.msPerQuantum / 1000;
        const t = q * k + (Number(leadMs) || 0) / 1000;
        lastFrameAt = performance.now();
        const continuous = qualityPrevQ !== null && q > qualityPrevQ;
        qualityPrevQ = q;
        observeQuality(Boolean(deps.isRecording?.()), continuous);
        let pose = camera.pose(t, 0, overview);
        // Écart du regard libre : appliqué à l'aperçu comme à la vidéo —
        // l'enregistrement reproduit ce que l'utilisateur voyait (constat
        // d'audit 2.5 : la vidéo ignorait l'écart, délibérément mais en
        // incohérence avec l'aperçu). Pendant l'enregistrement le geste
        // reste coupé (onLookDown) : l'écart est celui pris en aperçu,
        // conservé d'une lecture à l'autre dans la même vue.
        if (look.bearing || look.pitch) {
            pose = applyLookToPose(pose, look);
            // Relevé posé ICI, dans la branche qui ajuste réellement la
            // pose : une régression qui soustrairait la capture au regard
            // le viderait — le test de la vidéo ne passerait plus.
            lookFrame = { ...look };
            // Le plafond de relief de la trajectoire ne vaut que pour la pose
            // guidée — cap et inclinaison : pivoter le regard y déplace la
            // caméra vers un relief jamais sondé, augmenter l'inclinaison
            // annule le redressement. Plafond recalculé à l'instant pour la
            // pose réelle, sur le relief rendu (queryTerrainElevation,
            // exagération comprise) — la caméra ne rentre plus dans une
            // montagne, quel que soit le cap choisi (constat 2026-12-20).
            if (exaggeration() > 0) {
                let queried = 0;
                let answered = 0;
                const ceiling = posePitchCeiling(
                    { center: pose.center, zoom: pose.zoom, bearing: pose.bearing, viewH: survolMap.map.getCanvas().clientHeight || 800 },
                    (ll) => {
                        queried++;
                        const v = survolMap.map.queryTerrainElevation(ll);
                        if (Number.isFinite(v)) answered++;
                        return v;
                    },
                );
                lookGuard = { ceiling, queried, answered };
                pose.pitch = Math.min(pose.pitch, ceiling);
            }
        } else {
            lookFrame = null;
        }
        survolMap.map.jumpTo(pose);
        const inIntro = t < data.source.introEnd;
        const progress = inIntro ? 0 : trailProgressAt(data.trail, data.timeline, q);
        if (progress !== progressShown) {
            progressShown = progress;
            survolMap.setProgress(progress);
        }
        syncEstimated(progress);
        // Géocacheur : peint par le calque 2D de la page, dans le style du
        // thème, à sa place projetée (projector) — pas par la carte 3D.
        const head = inIntro ? null : data.source.sample(t);
        headShown = head ? [head.lon, head.lat] : null;
        syncReached(inIntro ? -1 : reachedIndex(data.timeline, q), q);
        syncLighting(q);
        // Rendu tout de suite, dans l'image d'OpenLayers en cours : les
        // calques 2D (géocacheur, fiches, photos) sont projetés avec cette
        // caméra — sans quoi MapLibre ne la dessinerait qu'à l'image
        // suivante, et ils seraient décalés d'une image en mouvement.
        survolMap.map.redraw();
        // Le bouton de réalignement dépend de l'état lecture/enregistrement,
        // que rien d'autre n'annonce à ce module.
        syncRealignButton();
        return true;
    }

    function syncReached(reached, q = null) {
        if (reached < reachedShown) {
            survolMap.clearReached();
            reachedShown = -1;
            currentShown = -1;
            dimReachedShown = -1;
            dimDayShown = -2;
            dimRuleShown = '';
        }
        for (let i = reachedShown + 1; i <= reached; i++) survolMap.setReached(i, true);
        reachedShown = Math.max(reachedShown, reached);
        // Atténuation des étapes passées (`play_past`, lot 5) : 'dim' toutes,
        // 'dim_days' hors journée en cours. Revue quand une étape est
        // atteinte ou que la journée change — jamais à chaque image.
        const rule = deps.getStyle().play_past || 'normal';
        const day = q != null ? timelineStateAt(data.timeline, q)?.day ?? -1 : -1;
        if (reached !== dimReachedShown || day !== dimDayShown || rule !== dimRuleShown) {
            // La boucle court sur les étapes un jour atténuées aussi : un
            // retour à « normal » en cours de lecture les retire.
            for (let i = 0; i <= Math.max(reached, dimReachedShown); i++) {
                const dim = rule !== 'normal' && i < reached && (rule === 'dim' || (data.timeline.stops[i]?.day ?? -1) !== day);
                survolMap.setDimmed(i, dim);
            }
            dimReachedShown = reached;
            dimDayShown = day;
            dimRuleShown = rule;
        }
        // Anneau de l'étape en cours (play_current du style, lot 5) : la
        // dernière atteinte — aucune avant la première ni hors lecture.
        const target = reached >= 0 && deps.getStyle().play_current ? reached : -1;
        if (target !== currentShown) {
            if (currentShown >= 0) survolMap.setCurrent(currentShown, false);
            if (target >= 0) survolMap.setCurrent(target, true);
            currentShown = target;
        }
    }

    // Éclairage selon l'heure de l'étape : au plus toutes les 2,5 quanta (la
    // teinte change lentement).
    function syncLighting(q) {
        // Météo du parcours activée : le vrai soleil (saison, latitude) mène
        // l'éclairage, à la place de l'heure seule.
        const clock = deps.lightClock?.(q) ?? null;
        const real = clock !== null;
        if (Math.abs(q - lastLightQ) < 2.5 && lastLightQ !== -Infinity && real === lastLightReal) return;
        lastLightQ = q;
        lastLightReal = real;
        lastLightClock = clock;
        const values = settings();
        const light = values.lighting === true ? lightingAt(real ? clock : timelineStateAt(data.timeline, q)?.minutes) : null;
        survolMap.setTint(light, values.lighting === true);
        survolMap.setSky(light, values.sky !== false);
    }

    // Repos (avant la lecture, à son arrêt) : vue d'ensemble, rien de
    // parcouru.
    function rest() {
        lastFrame = null;
        hideStallHint();
        // Au repos aucune pose n'est pilotée : le relevé ne doit pas garder
        // l'écart de la dernière image de la lecture passée.
        lookFrame = null;
        lastLightQ = -Infinity;
        if (!survolMap) return;
        // Densité de l'écran retrouvée après une capture haute résolution.
        restorePixelRatio();
        progressShown = 0;
        survolMap.setProgress(0);
        headShown = null;
        survolMap.setHead(null);
        survolMap.clearReached();
        reachedShown = -1;
        currentShown = -1;
        dimReachedShown = -1;
        dimDayShown = -2;
        dimRuleShown = '';
        if (stopsPlaying) {
            survolMap.setStopsPlayback(false);
            stopsPlaying = false;
        }
        if (estState !== null) {
            estState = null;
            survolMap.setEstimatedSpans(null);
            survolMap.setEstimatedDone([]);
        }
        survolMap.setTint(null, false);
        survolMap.setSky(null, settings().sky !== false);
        showOverview();
    }

    // Indication discrète du freinage pour tuiles manquantes. Elle est
    // temporisée par le temps réel plutôt que par les pas de simulation : la
    // lecture est justement ralentie, et c'est l'attente ressentie qui doit
    // dépasser quelques centaines de millisecondes.
    function hideStallHint() {
        stallSince = 0;
        if (!stallShown) return;
        stallShown = false;
        const node = el('parcours3dStall');
        if (node) node.hidden = true;
    }

    function syncStallHint(slowing) {
        if (!slowing || deps.isRecording?.()) {
            hideStallHint();
            return;
        }
        const now = performance.now();
        if (!stallSince) stallSince = now;
        if (stallShown || now - stallSince < STALL_HINT_DELAY_MS) return;
        const node = el('parcours3dStall');
        if (!node) return;
        stallShown = true;
        node.hidden = false;
    }

    // Vitesse de l'aperçu (crochet `playbackRate` du moteur, appelé par
    // mapgl.js à chaque image d'un aperçu, jamais en enregistrement) : 1, ou
    // moins tant qu'une zone de la vue est vide — freinage doux, au plus
    // MAX_HOLD_S d'affilée.
    function playbackRate(rawMs) {
        if (!active || !survolMap || settings().hold_tiles === false) {
            rate = 1;
            holdFor = 0;
            hideStallHint();
            return 1;
        }
        const dt = Math.max(0, Number(rawMs) || 0) / 1000;
        const blank = survolMap.uncoveredTiles() > 0;
        const wait = blank && holdFor < MAX_HOLD_S;
        holdFor = blank ? holdFor + dt : 0;
        const k = dt > 0 ? 1 - Math.exp(-dt / RATE_TAU_S) : 0;
        rate += ((wait ? 0 : 1) - rate) * k;
        if (rate > 0.995) rate = 1;
        heldSeconds += dt * (1 - rate);
        // Le taux lisse descend en quelques images : la pilule mesure la
        // période réellement freinée, pas seulement la présence d'une tuile
        // absente. Elle se referme dès que la vue est de nouveau couverte —
        // ou quand le plafond de retenue rend la main à la lecture.
        syncStallHint(wait && rate < 0.995);
        return rate;
    }

    function restorePixelRatio() {
        const wanted = quality().ratio();
        if (survolMap && Math.abs(survolMap.map.getPixelRatio() - wanted) > 1e-3) survolMap.map.setPixelRatio(wanted);
    }

    // Nouvel essai des tuiles en erreur encore requises à l'écran —
    // MapLibre ne retente jamais de lui-même, une panne passagère du relais
    // ou du service figerait la zone blanche dans toute la vidéo. Borné par
    // tuile (TILE_RETRY_MS) pour ne pas marteler le service sur une panne
    // durable ; les absences légitimes ne passent plus par là (le relais
    // IGN les sert transparentes, donc chargées).
    function retryErroredTiles() {
        const now = Date.now();
        let retried = false;
        for (const [sourceId, ids] of Object.entries(survolMap.erroredTiles())) {
            const due = ids.filter(({ z, x, y }) => {
                const key = `${sourceId}/${z}/${x}/${y}`;
                if (now - (tileRetries.get(key) || 0) < TILE_RETRY_MS) return false;
                tileRetries.set(key, now);
                return true;
            });
            if (due.length) {
                survolMap.refreshTiles(sourceId, due);
                retried = true;
            }
        }
        if (tileRetries.size > 5000) tileRetries.clear();
        return retried;
    }

    // Budget d'attente des tuiles du fond pour UNE image de la capture. Le
    // crochet `window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS` le réduit en e2e.
    function captureTileBudgetMs() {
        const override = Number(window.MYGCFLOW_CAPTURE_TILE_BUDGET_MS);
        return override > 0 ? override : CAPTURE_TILE_BUDGET_MS;
    }

    // Barrière tuiles de la capture : la carte au repos ET aucune zone
    // requise réellement vide — une tuile en erreur que rien ne couvre
    // dessine le fond gris, pas la carte : composer ainsi filmerait des
    // zones vides dans toute la vidéo sans que personne ne s'en aperçoive
    // (constat 2026-12-20 : la barrière passait avec zéro tuile chargée).
    // Les tuiles en erreur sont retentées dans la limite du budget de
    // l'image ; au-delà, l'erreur abandonne l'enregistrement
    // (abortRecordingOnError de mapgl.js en affiche la cause) plutôt que de
    // composer une image incomplète.
    async function captureTilesReady() {
        const started = performance.now();
        for (;;) {
            await survolMap.whenIdle(CAPTURE_IDLE_MS);
            if (!active || !survolMap) return;
            const basemapMissing = survolMap.uncoveredTiles('basemap', { includeErrored: true });
            // Relief activé : structure de l'image, au même titre que le
            // fond. L'ombrage est un habillage indépendant — attendu un
            // temps, mais un défaut ne bloque pas l'export.
            const terrainMissing = exaggeration() > 0 ? survolMap.uncoveredTiles('dem', { includeErrored: true }) : 0;
            const shadeWanted = settings().hillshade === true;
            const shadeRaw = shadeWanted ? survolMap.uncoveredTiles('demShade', { includeErrored: true }) : 0;
            // Recouvrement : la panne est finie, le drapeau retombe — une
            // panne ultérieure repaiera l'attente de grâce. Ombrage coupé :
            // shadeRaw vaut 0, le drapeau retombe pareil.
            if (!shadeRaw) hillshadeUnavailable = false;
            const shadeMissing = hillshadeUnavailable ? 0 : shadeRaw;
            if (!basemapMissing && !terrainMissing && !shadeMissing) {
                // Panne d'ombrage déjà constatée : l'image part sans attendre,
                // mais les tuiles en erreur continuent d'être retentées en
                // tâche de fond — si le service revient, le calque réapparaît
                // dans la vidéo en cours.
                if (shadeRaw) retryErroredTiles();
                return;
            }
            const elapsed = performance.now() - started;
            const budget = captureTileBudgetMs();
            if (elapsed >= budget) {
                if (basemapMissing) {
                    throw new Error(deps.t('Le fond de carte n’a pas pu être chargé complètement : la vidéo aurait contenu des zones vides. Vérifiez la connexion ou choisissez un autre fond de carte, puis relancez l’export.'));
                }
                if (terrainMissing) {
                    throw new Error(deps.t('Le relief n’a pas pu être chargé complètement : la vidéo aurait contenu un terrain incomplet. Vérifiez la connexion ou désactivez le relief, puis relancez l’export.'));
                }
            }
            // L'ombrage n'est pas structurel : quelques secondes d'attente,
            // puis l'image est acceptée avec un avertissement plutôt que de
            // sacrifier toute l'exportation à ce calque indépendant.
            const shadeBudget = Math.min(budget, 5000);
            if (!basemapMissing && !terrainMissing && shadeMissing && elapsed >= shadeBudget) {
                hillshadeUnavailable = true;
                if (Date.now() - hillshadeCaptureWarningAt > 60_000) {
                    hillshadeCaptureWarningAt = Date.now();
                    showToast(deps.t('L’ombrage du relief n’a pas pu être chargé complètement ; la vidéo continuera avec un ombrage partiel.'), 'warning', deps.t('Vue 3D'));
                }
                return;
            }
            retryErroredTiles();
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
    }

    // Capture image par image (crochet `captureReady`, attendu par mapgl.js
    // avant de composer chaque image) : la carte 3D à la densité de la
    // capture, puis au repos — tuiles du fond et du relief chargées. La pose
    // de l'image a déjà été faite par `frame` (crochet `camera`).
    async function captureReady(ratio) {
        if (!active || !survolMap) return;
        const map = survolMap.map;
        if (ratio > 0 && Math.abs(map.getPixelRatio() - ratio) > 1e-3) map.setPixelRatio(ratio);
        // Altitudes du trait encore en route (export lancé sitôt la vue
        // ouverte, long voyage à mesurer) : la trajectoire filmée en dépend
        // — l'altitude de la caméra y serait celle de la mer, sans plafond
        // d'inclinaison, et tout sauterait à leur arrivée en cours de
        // vidéo. Attendue avant la sonde : celle-ci ne peut même pas avoir
        // commencé sans elles, et sa relance est alors prise en charge par
        // la boucle ci-dessous. Un échec résout aussi : le mode dégradé
        // filme plutôt que de ne rien produire.
        await elevationsPending;
        if (!active || !survolMap) return;
        // Sonde du relief en cours (export lancé avant sa fin, rythme de la
        // capture différent du repos, redimensionnement) : la pose dépend
        // du plafond qu'elle calcule — composer sans elle filmerait
        // l'inclinaison sans plafond, puis son saut à son arrivée. Sa fin
        // repose la caméra : les tuiles attendues ensuite sont celles de la
        // pose définitive. La boucle couvre une reconstruction lancée
        // pendant l'attente.
        const repose = reposeCount;
        for (;;) {
            const pending = terrainPending;
            await pending;
            if (terrainPending === pending) break;
        }
        await captureTilesReady();
        // Pose reposée pendant l'attente : reposeLast a redemandé un rendu
        // d'OpenLayers, asynchrone — les calques 2D (géocacheur, fiches,
        // photos) montreraient l'ancienne projection dans la composition.
        if (reposeCount !== repose) deps.getMap()?.renderSync();
    }

    // Attribution peinte dans la vidéo : fond et relief de la carte 3D.
    function attributionText() {
        if (!active) return null;
        const holder = document.createElement('div');
        holder.innerHTML = currentBasemapDef().attribution || '';
        const base = holder.textContent.replace(/\s+/g, ' ').trim();
        return [base, deps.t('Relief : Terrain Tiles (Mapzen, AWS)')].filter(Boolean).join(' · ');
    }

    // Tout ce qui change les tuiles demandées par la lecture : trajectoire,
    // regard libre conservé, fond réellement demandé (son URL — la clé Stadia
    // en fait partie), projection, calque d'ombrage et taille de vue.
    function prepareKey() {
        const canvas = survolMap.map.getCanvas();
        const values = settings();
        const base = currentBasemapDef();
        // Taille CSS, pas le bitmap : celui-ci suit la densité de rendu, que
        // la qualité adaptative fait varier en cours de lecture — la
        // préparation serait sinon reprise à chaque cran d'adaptation alors
        // que les tuiles demandées ne dépendent que de la vue.
        return JSON.stringify({
            cam: cameraOptions(),
            elev: Boolean(data?.elevations),
            probed: Boolean(terrainCeiling?.values),
            relief: terrainCeiling?.key === terrainKey(),
            base: resolvedBasemap(),
            tiles: { url: base.url, maxzoom: base.maxzoom },
            globe: values.globe === true,
            hillshade: values.hillshade === true,
            look: { bearing: look.bearing, pitch: look.pitch },
            w: canvas.clientWidth,
            h: canvas.clientHeight,
            rev: dataRevision,
            ms: data?.source.msPerQuantum,
            mode: prepareModeOf(values.prepare),
        });
    }

    // Préparation de la carte (crochet `beforePlay`, attendu avant un
    // aperçu) : la caméra rejouée à vide, pose par pose, en attendant à
    // chaque fois que la carte soit au repos — la lecture retrouve ensuite
    // ses tuiles en mémoire. Faite une fois par jeu de réglages. « Démarrer
    // maintenant » l'écourte (la lecture suit quand même — les zones vides
    // seront gérées par son ralentissement) ; « Annuler » renonce à la
    // lecture, sortir de la vue de même — la promesse résout alors à false
    // (ui.js). N'est marquée faite qu'achevée sans délai dépassé : des
    // poses parties au bout du délai sans leurs tuiles doivent être
    // retentées (les tuiles déjà chargées rendent la reprise rapide).
    // La fenêtre paraît dès le clic, avant même l'attente des altitudes :
    // longue au premier chargement d'un grand voyage, cette phase est
    // annoncée (mesure du relief, barre indéterminée) et annulable comme
    // la répétition des poses — sans retour visuel, l'utilisateur n'avait
    // ni progression ni moyen d'abandonner.
    let cancelPrepare = null;
    let prepareRuns = 0;
    async function prepare({ force = false } = {}) {
        if (!active || !data || !survolMap) return null;
        // Une clé Stadia corrigée hors des contrôles 3D change l'URL sans
        // changer le fond choisi : la source est d'abord synchronisée, sinon
        // la signature viserait des tuiles que la carte ne demande pas.
        syncBasemap();
        // Mémorisée, la préparation est rendue avant toute attente ni
        // overlay : elle n'a pas été faite sans altitudes, et la clé encode
        // tout ce qui change les tuiles — inutile d'attendre pour rien.
        let mode = PREPARE_MODES[prepareModeOf(settings().prepare)];
        const memoKey = prepareKey();
        if (!force && preparedKey === memoKey) return preparation;
        preparing = true;
        prepareRuns += 1;
        let skipped = false;
        let aborted = false;
        let wake = null;
        const woken = new Promise((resolve) => { wake = resolve; });
        cancelPrepare = (how) => { if (how === 'skip') skipped = true; else aborted = true; wake(); };
        const overlay = document.createElement('div');
        overlay.className = 'parcours-3d-prepare';
        overlay.setAttribute('role', 'status');
        const title = document.createElement('div');
        title.className = 'parcours-3d-prepare-title';
        title.textContent = deps.t('Préparation du survol 3D');
        // Phases de l'attente, plus parlantes que la seule mesure du relief
        // puis un comptage technique de poses : analyse (altitudes du
        // parcours), trajectoire (sonde et poses), chargement des cartes.
        const stepsNode = document.createElement('ul');
        stepsNode.className = 'parcours-3d-prepare-steps';
        const phaseOrder = ['analysis', 'trajectory', 'maps'];
        const phaseLabels = {
            analysis: deps.t('Analyse du parcours'),
            trajectory: deps.t('Calcul de la trajectoire'),
            maps: deps.t('Chargement des cartes'),
        };
        const stepNodes = new Map();
        for (const phase of phaseOrder) {
            const item = document.createElement('li');
            item.className = 'parcours-3d-prepare-step';
            item.dataset.phase = phase;
            const marker = document.createElement('span');
            marker.className = 'parcours-3d-prepare-step-marker';
            marker.setAttribute('aria-hidden', 'true');
            const text = document.createElement('span');
            text.textContent = phaseLabels[phase];
            item.append(marker, text);
            stepsNode.append(item);
            stepNodes.set(phase, item);
        }
        const bar = document.createElement('div');
        bar.className = 'parcours-3d-prepare-bar';
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-label', deps.t('Préparation du survol 3D'));
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', '100');
        const fill = document.createElement('div');
        fill.className = 'parcours-3d-prepare-fill';
        bar.append(fill);
        const label = document.createElement('div');
        label.className = 'parcours-3d-prepare-line';
        const time = document.createElement('div');
        time.className = 'parcours-3d-prepare-time';
        time.hidden = true;
        const note = document.createElement('div');
        note.className = 'parcours-3d-prepare-note';
        note.textContent = deps.t('Le réseau semble lent, le chargement continue.');
        note.hidden = true;
        const actions = document.createElement('div');
        actions.className = 'parcours-3d-prepare-actions';
        const skip = document.createElement('button');
        skip.type = 'button';
        skip.className = 'btn btn-sm btn-light parcours-3d-prepare-skip';
        skip.textContent = deps.t('Démarrer maintenant');
        skip.addEventListener('click', () => cancelPrepare?.('skip'));
        const abort = document.createElement('button');
        abort.type = 'button';
        abort.className = 'btn btn-sm btn-outline-light parcours-3d-prepare-abort';
        abort.textContent = deps.t('Annuler');
        abort.addEventListener('click', () => cancelPrepare?.('abort'));
        actions.append(skip, abort);
        overlay.append(title, stepsNode, bar, label, time, note, actions);
        let currentPhase = 'analysis';
        const setPhase = (phase) => {
            currentPhase = phase;
            const currentIndex = phaseOrder.indexOf(phase);
            for (const [name, item] of stepNodes) {
                const index = phaseOrder.indexOf(name);
                item.classList.toggle('is-done', index < currentIndex);
                item.classList.toggle('is-current', index === currentIndex);
                if (index === currentIndex) item.setAttribute('aria-current', 'step');
                else item.removeAttribute('aria-current');
            }
            if (phase === 'analysis') label.textContent = deps.t('Mesure du relief du parcours…');
            else if (phase === 'trajectory') label.textContent = deps.t('Calcul de la trajectoire de la caméra…');
            else paint();
        };
        // Phase préalable : attente des altitudes et de la sonde du relief.
        // La progression n'y a pas de sens (barre indéterminée), et
        // « Démarrer maintenant » y est désactivé : sans la trajectoire
        // filmée, la lecture filmerait la caméra au niveau de la mer —
        // précisément ce que l'attente empêche.
        fill.classList.add('indeterminate');
        skip.disabled = true;
        host?.append(overlay);
        // Cadrage d'avant le lancement, restitué en cas d'annulation : la
        // répétition des poses déplace la caméra, qui resterait sinon sur
        // la pose interrompue.
        const beforePose = (() => {
            const m = survolMap.map;
            return { center: m.getCenter().toArray(), zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing() };
        })();
        const startedAt = performance.now();
        let timeouts = 0;
        let done = 0;
        // Vide tant que la trajectoire n'est pas calculable : le relevé
        // d'une préparation annulée pendant l'attente reste honnête
        // (aucune pose préparée, aucune couverture).
        let poses = [];
        // Clé et regard figés au moment où les poses sont réellement
        // calculées — après les attentes — puis comparés à la fin : une clé
        // prise au clic mémoriserait sous d'anciens réglages une répétition
        // faite avec les nouveaux (ou l'inverse).
        let runKey = null;
        let runVersion = prepareInputsVersion;
        let runLook = { ...look };
        // Horloge séparée de `startedAt` : l'estimation ne doit pas tenir
        // compte de la mesure du relief ni du calcul de la trajectoire,
        // sinon elle commence fortement surestimée — l'utilisateur attend
        // alors un temps qui fond soudainement sans raison visible.
        let posesStartedAt = 0;
        let slowNetwork = false;
        const showSlowNetwork = () => {
            if (slowNetwork) return;
            slowNetwork = true;
            note.hidden = false;
        };
        // Chacune des deux attentes initiales est réseau (altitudes du
        // trait, puis sonde du relief). Leur minuteur est séparé du calcul
        // synchrone des poses qui suit : une trajectoire longue à calculer
        // sur une machine lente ne doit pas être accusée d'être le réseau.
        let initialSlowTimer = setTimeout(showSlowNetwork, 10_000);
        const paint = () => {
            const percent = poses.length ? Math.round((done / poses.length) * 100) : 100;
            fill.style.width = `${percent}%`;
            if (currentPhase !== 'maps') {
                bar.removeAttribute('aria-valuenow');
                return;
            }
            bar.setAttribute('aria-valuenow', String(percent));
            label.textContent = deps.t('${percent} %', { percent });
            // Estimation linéaire sur le rythme constaté pendant le
            // chargement des cartes seulement — grossière en début de
            // parcours, de plus en plus juste.
            const elapsed = posesStartedAt ? (performance.now() - posesStartedAt) / 1000 : 0;
            const left = done > 1 && done < poses.length
                ? Math.max(1, Math.ceil((elapsed / done) * (poses.length - done)))
                : null;
            if (left == null) {
                time.hidden = true;
                time.textContent = '';
            } else {
                time.textContent = left === 1
                    ? deps.t('Encore environ une seconde')
                    : deps.t('Encore environ ${left} secondes', { left });
                time.hidden = false;
            }
        };
        setPhase('analysis');
        paint();
        try {
            // Les poses préparées sont celles de la trajectoire — qui
            // dépend des altitudes du trait comme le plafond : préparer
            // sans elles chargerait les tuiles d'une caméra au niveau de la
            // mer, pas de la lecture réelle. L'attente court contre
            // l'annulation : la vue peut être fermée pendant ces attentes —
            // la carte n'existe alors plus, la lecture ne démarre pas.
            await Promise.race([
                (async () => {
                    // Les promesses sont souvent déjà résolues (voyage court,
                    // cache chaud) ; les transitions se ferment alors dans la
                    // même seconde. Sur un grand voyage, elles rendent au
                    // contraire visibles les deux calculs qui précèdent le
                    // chargement des cartes.
                    await elevationsPending;
                    clearTimeout(initialSlowTimer);
                    if (active && survolMap && !skipped && !aborted) {
                        setPhase('trajectory');
                        initialSlowTimer = setTimeout(showSlowNetwork, 10_000);
                    }
                    await terrainPending;
                    clearTimeout(initialSlowTimer);
                })(),
                woken,
            ]);
            if (active && survolMap && !aborted) {
                // Le mode relu ici est celui effectivement préparé ; la clé,
                // la version et le regard sont figés avec lui, après les
                // attentes — jamais à l'instant du clic.
                mode = PREPARE_MODES[prepareModeOf(settings().prepare)];
                runKey = prepareKey();
                runVersion = prepareInputsVersion;
                runLook = { ...look };
                const guided = preparePoses(keyPoses(data.source, fullCameraOptions(), overview, {
                    viewPx: survolMap.map.getCanvas().clientWidth, fraction: mode.fraction, seconds: mode.seconds,
                }), prepareModeOf(settings().prepare));
                poses = guided.map((pose) => applyLookToPose(pose, runLook));
            }
            // La répétition des poses commence : la progression a un sens,
            // et démarrer sans attendre la fin devient possible. L'horloge
            // de l'estimation part ici seulement — la mesure du relief et
            // la sonde ne sont pas du chargement de cartes.
            setPhase('maps');
            posesStartedAt = performance.now();
            clearTimeout(initialSlowTimer);
            fill.classList.remove('indeterminate');
            skip.disabled = false;
            paint();
            let consecutiveTimeouts = 0;
            for (let i = 0; i < poses.length; i++) {
                if (!active || skipped || aborted) break;
                const { t: _t, ...pose } = poses[i];
                survolMap.map.jumpTo(pose);
                // L'attente est interrompue par l'annulation — sans elle, une
                // carte détruite (sortie de la vue) laisserait courir le
                // délai à chaque pose.
                const idle = await Promise.race([survolMap.whenIdle(mode.idleMs), woken]);
                if (!active || skipped || aborted) break;
                if (idle !== true) {
                    timeouts += 1;
                    consecutiveTimeouts += 1;
                    // Un délai dépassé peut être un accident ; deux de suite
                    // décrivent un réseau qui ne suit pas la répétition des
                    // poses. Le message reste ensuite visible : il explique
                    // encore la longueur de l'attente.
                    if (consecutiveTimeouts >= 2) showSlowNetwork();
                } else {
                    consecutiveTimeouts = 0;
                }
                done = i + 1;
                paint();
            }
        } finally {
            clearTimeout(initialSlowTimer);
            preparing = false;
            cancelPrepare = null;
            overlay.remove();
        }
        const inputsStale = Boolean(runKey && active && survolMap
            && (runVersion !== prepareInputsVersion || runKey !== prepareKey()));
        preparation = {
            poses: poses.length,
            coverT: poses.length ? poses[poses.length - 1].t : 0,
            done,
            seconds: (performance.now() - startedAt) / 1000,
            timeouts,
            skipped,
            aborted,
            stale: inputsStale,
            look: { ...runLook },
            firstBearing: poses[0]?.bearing ?? null,
            lastBearing: poses.length ? poses[poses.length - 1].bearing : null,
        };
        if (!active || !survolMap) return false;
        if (aborted) {
            // La répétition des poses a déplacé la caméra : l'utilisateur
            // retrouve le cadrage qu'il avait avant de lancer l'aperçu (au
            // repos, la carte s'oriente librement — ce n'est pas forcément
            // la vue d'ensemble).
            survolMap.map.jumpTo(beforePose);
            return false;
        }
        if (!inputsStale && preparationMemorable({ timeouts, skipped, aborted })) preparedKey = runKey;
        if (lastFrame) reposeLast();
        else showOverview();
        return preparation;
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

    // Borne une attente de l'ouverture. La promesse d'origine peut rester
    // pendante après échéance (un événement MapLibre jamais émis ne peut pas
    // être annulé) : Promise.race y reste abonnée, donc elle ne devient pas
    // un rejet non traité, et le nettoyage du catch retire la carte.
    function withOpeningTimeout(promise, timeoutMs) {
        let timer = null;
        const expired = new Promise((_, reject) => {
            timer = setTimeout(() => {
                const err = new Error('ouverture expirée');
                err.code = OPENING_TIMEOUT_CODE;
                reject(err);
            }, timeoutMs);
        });
        return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
    }

    // WebGL, que la carte 3D exige : sondé avant de poser quoi que ce soit —
    // le constructeur ne lèverait qu'une erreur générique là où l'indisponible
    // est le cas courant (carte graphique intégrée ancienne, bureau à distance).
    function webglAvailable() {
        try {
            const canvas = document.createElement('canvas');
            return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl'));
        } catch (_) {
            return false;
        }
    }

    // Bascule impossible : l'utilisateur est averti, l'erreur relevée, le
    // bouton revient à son état de repos — setEnabled enregistre alors
    // `enabled: false`, la préférence ne retente pas à chaque chargement.
    function enterFailed(message) {
        error = message;
        showToast(message, 'error', deps.t('Vue 3D'));
        syncButton();
        return false;
    }

    // Indication flottante de chargement (#parcours3dLoading, posée sur la
    // carte, non bloquante) : programmée à l'entrée de la vue, elle n'apparaît
    // que si le chargement dure — annulée avant même d'avoir été visible sur
    // une machine rapide. Elle vit ensuite jusqu'au premier rendu stable
    // (appel dans enter()), à l'échec ou à la sortie de la vue.
    function hideOpeningHint() {
        openingSeq++;
        clearTimeout(openingHintTimer);
        openingHintTimer = null;
        const node = el('parcours3dLoading');
        if (node) node.hidden = true;
    }

    function scheduleOpeningHint() {
        const seq = ++openingSeq;
        clearTimeout(openingHintTimer);
        openingHintTimer = setTimeout(() => {
            if (seq !== openingSeq) return;
            const node = el('parcours3dLoading');
            if (node) node.hidden = false;
        }, OPENING_HINT_DELAY_MS);
    }

    async function enter() {
        if (active) return true;
        if (entering) return entering;
        opening = true;
        scheduleOpeningHint();
        syncButton();
        entering = (async () => {
            const olMap = deps.getMap();
            if (!olMap) return false;
            try {
                await loadMapLibre();
            } catch (_) {
                return enterFailed(deps.t('La vue 3D n’a pas pu démarrer : le chargement de MapLibre a échoué.'));
            }
            if (!webglAvailable()) {
                return enterFailed(deps.t('La vue 3D n’a pas pu démarrer : WebGL est indisponible dans ce navigateur.'));
            }
            try {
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
                basemapShown = basemapSignature();
                survolMap.map.on('move', trackPopupAnchor);
                // Les calques 2D gardés en vue 3D (aperçu des fiches au
                // repos, habillages en lecture) suivent la caméra : leur
                // projection change à chaque mouvement.
                survolMap.map.on('move', () => deps.getMap()?.render());
                bindLook();
                await withOpeningTimeout(survolMap.ready, OPENING_STYLE_TIMEOUT_MS);
                applySettings();
                applyData();
                // Nouvelle tentative naturelle des vignettes en repli (le
                // panneau des fonds redevient visible avec la vue) — la
                // recomposition est indolore grâce au cache navigateur.
                composeBasemapThumbs();
                olMap.on('change:size', onOlResize);
                active = true;
                syncButton();
                // L'indication flottante reste posée jusqu'au premier rendu
                // stable — tuiles et relief de la vue d'ensemble arrivés —,
                // au plus le plafond de sécurité : une tuile indisponible ne
                // la fige pas. La séquence la lie à CETTE ouverture : une
                // sortie ou une réouverture entre-temps l'invalide.
                const seq = openingSeq;
                // catch : une carte détruite entre-temps ne doit ni crier
                // au rejet ni figer l'indication.
                survolMap.whenIdle(OPENING_IDLE_CAP_MS).catch(() => {}).then(() => {
                    if (seq === openingSeq) hideOpeningHint();
                });
                return true;
            } catch (err) {
                // La page reste en 2D utilisable : tout ce qui a pu être posé
                // est restitué (couches OpenLayers masquées, hôte dans le
                // viewport), la carte éventuellement construite retirée.
                deps.getMap()?.un('change:size', onOlResize);
                restoreOl?.();
                restoreOl = null;
                window.removeEventListener('blur', cancelLookDrag);
                document.removeEventListener('visibilitychange', cancelLookDragWhenHidden);
                cancelLookDrag();
                try { survolMap?.map.remove(); } catch (_) { /* construction inachevée */ }
                survolMap = null;
                host?.remove();
                host = null;
                return enterFailed(err?.code === OPENING_TIMEOUT_CODE
                    ? deps.t('La vue 3D n’a pas pu démarrer : la carte ne répond pas.')
                    : deps.t('La vue 3D n’a pas pu démarrer : ${message}', { message: err?.message || '?' }));
            }
        })();
        try {
            return await entering;
        } finally {
            entering = null;
            // Les commandes reviennent à leur état de repos dans TOUS les
            // chemins — succès comme échec ou exception.
            opening = false;
            syncButton();
            // À l'échec plus rien ne se chargera : l'indication est refermée
            // avec l'ouverture. Au succès elle vit jusqu'au premier rendu
            // stable, refermée par l'attente ci-dessus.
            if (!active) hideOpeningHint();
        }
    }

    // Chronologie lue avant la création de la carte : la vue d'ensemble et le
    // fond « auto » en dépendent.
    async function refreshDataNow() {
        const { timeline, ordered, msPerQuantum } = deps.getState();
        if (!timeline?.stops?.length) {
            bumpDataRevision();
            data = null;
            refreshDataWarm = null;
            return;
        }
        const ms = msPerQuantum || 100;
        bumpDataRevision();
        data = makeData(timeline, ordered, ms);
        refreshDataWarm = { timeline, ordered, ms };
        elevationsPending = startElevations(data);
    }

    // --- Regard libre pendant la lecture --------------------------------------
    //
    // Le glisser pivote le regard (écart mémorisé, appliqué par frame()),
    // le double-clic réaligne sur le trajet. Le geste n'existe que pendant
    // la lecture (pause comprise) et hors enregistrement — au repos, la
    // carte garde ses interactions natives. Pendant la lecture, les gestes
    // natifs (déplacement, rotation, zoom au double-clic) sont coupés : ils
    // seraient de toute façon effacés à l'image suivante, et le déplacement
    // se battant contre le guidage ne ferait que trembler.

    function lookPlaybackRunning() {
        return document.getElementById('controlBar')?.getAttribute('data-playback-state') === 'running';
    }

    function syncLookInteractions() {
        const map = survolMap?.map;
        if (!map) return;
        const running = lookPlaybackRunning();
        if (!running) hideStallHint();
        for (const handler of [map.dragPan, map.dragRotate, map.doubleClickZoom]) {
            if (!handler) continue;
            if (running) handler.disable();
            else handler.enable();
        }
        syncRealignButton();
    }

    function bindLook() {
        const canvas = survolMap?.map.getCanvas();
        if (!canvas) return;
        canvas.addEventListener('pointerdown', onLookDown);
        canvas.addEventListener('pointermove', onLookMove);
        canvas.addEventListener('pointerup', onLookUp);
        canvas.addEventListener('pointercancel', onLookUp);
        canvas.addEventListener('lostpointercapture', onLookUp);
        canvas.addEventListener('dblclick', onLookDblclick);
        window.addEventListener('blur', cancelLookDrag);
        document.addEventListener('visibilitychange', cancelLookDragWhenHidden);
        const bar = document.getElementById('controlBar');
        if (bar) {
            lookObserver = new MutationObserver(syncLookInteractions);
            lookObserver.observe(bar, { attributes: true, attributeFilter: ['data-playback-state'] });
        }
        syncLookInteractions();
    }

    function releaseLookCapture(pointerId) {
        const canvas = survolMap?.map.getCanvas();
        try {
            if (canvas?.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
        } catch (_) {
            // Le pointeur peut déjà être parti (annulation système, sortie de
            // la page) : la fin du geste ne dépend pas de cette libération.
        }
    }

    function cancelLookDrag() {
        if (!lookDrag) return;
        const pointerId = lookDrag.pointerId;
        lookDrag = null;
        releaseLookCapture(pointerId);
    }

    function cancelLookDragWhenHidden() {
        if (document.hidden) cancelLookDrag();
    }

    function onLookDown(event) {
        if (!lookPlaybackRunning() || deps.isRecording?.()) return;
        if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return;
        lookDrag = { pointerId: event.pointerId, button: event.button, x: event.clientX, y: event.clientY };
        // Sans capture, un relâchement au-dessus d'un panneau ou hors de la
        // carte n'arrive jamais au canevas : le retour de la souris, bouton
        // pourtant levé, continuait de pivoter le regard.
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_) {}
    }

    function onLookMove(event) {
        if (!lookDrag || event.pointerId !== lookDrag.pointerId) return;
        // Garde-fou même si un pointerup est perdu malgré la capture (copie
        // d'écran système, geste interrompu par le navigateur, souris
        // débranchée) : aucun bouton suivi enfoncé = le geste est terminé.
        const mask = event.pointerType === 'mouse' && lookDrag.button === 2 ? 2 : 1;
        if (event.pointerType === 'mouse' && (event.buttons & mask) === 0) {
            cancelLookDrag();
            return;
        }
        const dx = event.clientX - lookDrag.x;
        const dy = event.clientY - lookDrag.y;
        lookDrag.x = event.clientX;
        lookDrag.y = event.clientY;
        const canvas = survolMap?.map.getCanvas();
        if (!canvas) return;
        // Sensibilité proche du pivot natif : traverser la vue en largeur
        // tourne le regard d'un demi-tour, en hauteur d'un quart. Glisser
        // vers le haut monte le regard vers l'horizon.
        look = {
            bearing: look.bearing + (dx * 180) / canvas.clientWidth,
            pitch: Math.max(-70, Math.min(70, look.pitch - (dy * 90) / canvas.clientHeight)),
        };
        prepareInputsVersion++;
        // Lecture figée (pause) : plus aucune image n'est pilotée — la pose
        // est reposée tout de suite, sinon le geste n'apparaîtrait qu'à la
        // reprise. En lecture, les images suffisent (une toutes les ~16 ms).
        if (performance.now() - lastFrameAt > 100) reposeLast();
        syncRealignButton();
    }

    function onLookUp(event) {
        if (lookDrag?.pointerId === event.pointerId) cancelLookDrag();
    }

    // Réalignement du regard sur le trajet : double-clic sur la carte ou
    // bouton de la pilule — le double-clic ne se devine pas. L'écart survit
    // à l'arrêt de l'aperçu et part en export tant que la vue reste ouverte :
    // la pilule reste donc visible au repos, pas seulement pendant la lecture.
    // Pendant l'enregistrement elle se retire : le geste y est coupé et la
    // carte doit rester nette (l'écart, lui, continue d'être filmé).
    // Verrou central, pas seulement dans les gestes : un double-clic ou le
    // bouton de l'onglet Export pendant la capture effacerait l'écart en
    // cours de vidéo — la caméra reviendrait brutalement dans l'axe du
    // parcours au milieu du film (constat de revue 2026-12).
    function realignLook() {
        if (deps.isRecording?.()) return;
        if (!look.bearing && !look.pitch) return;
        look = { bearing: 0, pitch: 0 };
        prepareInputsVersion++;
        lookGuard = null;
        reposeLast();
        syncRealignButton();
    }

    function syncRealignButton() {
        const customized = look.bearing !== 0 || look.pitch !== 0;
        const notice = el('parcours3dLookNotice');
        if (notice) {
            const show = active && customized && !deps.isRecording?.();
            // Appelée à chaque image de la lecture : n'écrire qu'au changement.
            if (notice.hidden !== !show) notice.hidden = !show;
        }
        // Même état rappelé dans l'onglet Export : la pilule de la carte ne
        // suffit pas à qui règle la vidéo sans regarder l'aperçu. Pendant
        // l'enregistrement, en revanche, le rappel se retire : son bouton
        // Réaligner serait inopérant (verrou de realignLook) et l'écart ne
        // peut plus changer jusqu'à la fin de la capture.
        const exportNotice = el('parcours3dLookExportNotice');
        if (exportNotice) {
            const showExport = active && customized && !deps.isRecording?.();
            if (exportNotice.hidden !== !showExport) exportNotice.hidden = !showExport;
        }
    }

    function onLookDblclick(event) {
        if (!lookPlaybackRunning()) return;
        if (!look.bearing && !look.pitch) return;
        realignLook();
        event.preventDefault();
    }

    // Bulle d'une étape ouverte en vue 3D : [lon, lat] de l'étape, reprojetée
    // à chaque mouvement de la caméra pour que la bulle la suive (le
    // positionnement d'OpenLayers est géographique, la conversion passe par
    // le pixel de la carte 3D — le reste est affaire de moveMapPopup).
    let popupAnchor = null;

    function trackPopupAnchor() {
        if (!popupAnchor || !survolMap) return;
        const olMap = deps.getMap();
        if (!olMap) return;
        const p = survolMap.map.project(popupAnchor);
        if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return;
        deps.movePopup?.(olMap.getCoordinateFromPixel([p.x, p.y]));
    }

    function exit() {
        if (!active) return;
        active = false;
        // Indication de chargement encore posée (sortie avant le premier
        // rendu stable) : la carte 3D n'est plus là, elle se referme avec
        // elle — et l'attente du repos de l'ouverture est invalidée.
        hideOpeningHint();
        hideStallHint();
        // Préparation en cours : interrompue aussitôt — sa promesse résout à
        // false, la lecture ne démarre pas.
        cancelPrepare?.();
        camera = null;
        lastFrame = null;
        terrainCeiling = null;
        preparedKey = null;
        tileRetries.clear();
        lookObserver?.disconnect();
        lookObserver = null;
        window.removeEventListener('blur', cancelLookDrag);
        document.removeEventListener('visibilitychange', cancelLookDragWhenHidden);
        cancelLookDrag();
        look = { bearing: 0, pitch: 0 };
        lookFrame = null;
        // Bulle d'une étape ouverte : son ancre projetée ne veut plus rien
        // dire sur la carte 2D retrouvée.
        popupAnchor = null;
        deps.hidePopup?.();
        deps.getMap()?.un('change:size', onOlResize);
        restoreOl?.();
        restoreOl = null;
        survolMap?.map.remove();
        survolMap = null;
        host?.remove();
        host = null;
        syncButton();
    }

    // Taille de la carte changée (disposition, panneau latéral, plein écran,
    // capture haute résolution) : la trajectoire dépend de la taille de vue
    // (zoom automatique, recul de la caméra) — refaite, après le dernier
    // redimensionnement d'une rafale.
    let resizeTimer = null;
    function onOlResize() {
        prepareInputsVersion++;
        survolMap?.map.resize();
        computeOverview();
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            if (!active) return;
            rebuildCamera();
            if (!lastFrame) showOverview();
        }, 150);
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

    // Enregistrement temporisé, comme les autres réglages numériques de
    // l'app (settings_api.mjs) : une rafale de curseur n'écrit qu'une fois.
    // Chaque patch porte le bloc COMPLET — la fusion des écritures
    // regroupées est superficielle, un patch à une clé y perdrait les
    // modifications de la clé précédente.
    const saveDebounced = makeDebouncedSettingsSaver(500);

    // Écriture d'un patch de réglages. Les clés techniques (`enabled`,
    // `prepare`, `hold_tiles`) vont toujours dans la préférence globale,
    // qui porte le bloc complet — la fusion des écritures regroupées est
    // superficielle. Les clés artistiques rejoignent les surcharges éparses
    // du parcours ouvert ; sans parcours ouvert, elles écrivent le défaut
    // global comme avant.
    function save(patch) {
        prepareInputsVersion++;
        const artistic = {};
        const global = {};
        for (const [key, value] of Object.entries(patch)) {
            if (ARTISTIC_KEYS.includes(key) && deps.parcoursSelected?.()) artistic[key] = value;
            else global[key] = value;
        }
        if (Object.keys(global).length) {
            mirror = { ...globalSettings(), ...global };
            if (window.userSettings) window.userSettings.survol3d = { ...mirror };
            saveDebounced({ survol3d: { ...mirror } });
        }
        if (Object.keys(artistic).length) {
            // Une clé revenue exactement au défaut global est retirée des
            // surcharges : le parcours suit à nouveau la préférence — même
            // régime que le style et les cartons.
            const next = { ...parcoursOverrides };
            const base = globalSettings();
            for (const [key, value] of Object.entries(artistic)) {
                if (JSON.stringify(value) === JSON.stringify(base[key])) delete next[key];
                else next[key] = value;
            }
            parcoursOverrides = next;
            deps.saveParcoursSurvol3d?.(next);
        }
        syncFollowGlobalUI();
    }

    // Ouverture ou fermeture d'un parcours : les surcharges artistiques sont
    // remplacées — contrôles, carte au repos et caméra suivent les valeurs
    // effectives, comme après un réglage à la main.
    function setParcoursOverrides(overrides) {
        prepareInputsVersion++;
        parcoursOverrides = overrides && typeof overrides === 'object' ? { ...overrides } : {};
        syncFollowGlobalUI();
        showSettings();
        if (!survolMap) return;
        applySettings();
        rebuildCameraSoon();
    }

    // « Suivre les réglages globaux » : visible seulement quand un parcours
    // ouvert porte au moins une surcharge 3D — sans surcharge, il suit déjà
    // la préférence et l'action n'aurait aucun effet. Les deux instances
    // (Animation › Caméra et Style › Cartes) sont le même élément, visibilité
    // synchronisée.
    function syncFollowGlobalUI() {
        const visible = Boolean(deps.parcoursSelected?.()) && Object.keys(parcoursOverrides).length > 0;
        for (const btn of document.querySelectorAll('.p3d-follow-global')) btn.hidden = !visible;
        // L'indication « Certains réglages 3D sont propres à ce parcours »
        // suit exactement la même visibilité (lot 8C.4) : sans elle, la
        // seule présence du bouton laissait deviner la situation.
        for (const note of document.querySelectorAll('.p3d-follow-note')) note.hidden = !visible;
    }

    // Valeurs d'usine d'une famille de clés, lues dans les défauts des
    // recettes (CAMERA_SETTING_DEFAULTS de survol3d_presets.mjs).
    function factoryValues(keys) {
        return Object.fromEntries(keys.map((key) => [key, CAMERA_SETTING_DEFAULTS[key]]));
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

    // Le curseur d'intensité n'a d'effet que sur un relief affiché : relief
    // coupé, il est désactivé plutôt que réglable sans effet visible — et la
    // ligne discrète sous la ligne du curseur dit pourquoi (une commande
    // désactivée ne reçoit pas le survol, une infobulle n'y expliquerait
    // rien, tactile compris). Le bouton de remise à ×1 le suit : remettre le
    // neutre sur un réglage sans effet n'a pas de sens immédiat ; il est en
    // outre inopérant quand la valeur est déjà ×1 — désactivé plutôt que
    // caché, sa présence annonce la possibilité et son état qu'elle est sans
    // objet. L'ombrage, lui, reste actif — c'est un calque indépendant, qui
    // se lit même sur la carte à plat.
    function syncTerrainDependents() {
        const input = el('p3dExaggeration');
        const off = settings().terrain === false;
        if (input) input.disabled = off;
        const atNeutral = !input || Number(input.value) === 1;
        const reset = el('btnP3dExaggerationReset');
        if (reset) reset.disabled = off || atNeutral;
        const hint = el('p3dExaggerationOffHint');
        if (hint) hint.hidden = !off;
        // Le repère de ×1 ne sert que hors du neutre : exactement à ×1 il se
        // peindrait sur le pouce (il est posé après l'input, donc au-dessus) —
        // masqué, sa disparition en venant confirme au contraire la position.
        const tick = input?.closest('.p3d-range-holder')?.querySelector('.p3d-range-tick');
        if (tick) tick.hidden = atNeutral;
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
        syncPresetUI();
        syncBasemapGallery();
        syncTerrainDependents();
    }

    // --- Préréglages de la caméra (survol3d_presets.mjs) -----------------------
    //
    // Un préréglage est un point de départ, pas un mode verrouillé : l'état
    // est dérivé des valeurs, jamais enregistré. La carte du préréglage que
    // portent exactement les réglages est enfoncée ; tout ajustement qui s'en
    // écarte la vide et fait paraître la mention « Personnalisé ».
    // CAMERA_KEYS et AMBIANCE_KEYS — les familles des actions « Valeurs
    // d'usine » — viennent du module des recettes, qu'elles partitionnent.

    // --- Galerie des fonds (lot 8) ---------------------------------------------
    //
    // Cartes à vignettes du bloc Cartes 3D (templates/menu_style.html), dans
    // le langage des cartes 2D. Le select #p3dBasemap, masqué, reste l'état
    // lu par readControl/save et piloté par les contrôles génériques : les
    // cartes ne font que l'écrire puis émettre son change — toute la chaîne
    // (enregistrement, surcharge, carte) est celle du réglage à la main.

    // Tuiles d'échantillon posées une fois à l'init puis re-posées à chaque
    // entrée dans la vue : le même carreau pour tous les fonds
    // (survol3d_thumbs.mjs) les rend directement comparables, et la
    // recomposition est la nouvelle tentative naturelle des vignettes en
    // repli — pas de mécanisme de retentative dédié (le cache navigateur
    // rend la repose des tuiles en place indolore). 'auto' compose ses deux
    // fonds côte à côte. La clé Stadia est relue à chaque composition — la
    // vignette suit une clé corrigée en cours de session à la prochaine
    // entrée dans la vue (la carte, elle, la relit à chaque fond posé).
    function composeBasemapThumbs() {
        const stadiaKey = (window.userSettings?.stadia_api_key || '').trim();
        for (const holder of document.querySelectorAll('[data-p3d-thumb]')) {
            const parts = thumbParts(holder.dataset.p3dThumb, { stadiaKey });
            if (!parts.length) continue;
            holder.textContent = '';
            parts.forEach((part, i) => {
                const img = document.createElement('img');
                img.alt = '';
                img.loading = 'lazy';
                if (parts.length === 2) img.className = i === 0 ? 'p3d-thumb-left' : 'p3d-thumb-right';
                // Tuile d'échantillon en erreur (hors ligne, panne du
                // service) : repli visuel à la place de l'image brisée —
                // la carte reste sélectionnable, une tuile d'échantillon
                // indisponible ne dit rien de la disponibilité du fond.
                // L'écouteur est posé AVANT le src : les événements image
                // partent toujours en tâche, même depuis le cache — aucun
                // error ne peut être raté.
                img.addEventListener('error', () => showThumbFallback(img, part.icon));
                img.src = part.url;
                holder.appendChild(img);
            });
        }
    }

    // Repli visuel d'une vignette en erreur : l'<img> est remplacée par un
    // fond neutre portant l'icône du fond — posé dans la même case (moitié
    // comprise, pour la composition d'« auto » : chaque moitié replie
    // indépendamment sur l'icône de SON fond, l'histoire du choix
    // automatique survit même à l'échec des deux). Décoratif : le nom du
    // fond est déjà porté par la carte.
    function showThumbFallback(img, icon) {
        if (!img.parentNode) return;
        const fallback = document.createElement('span');
        fallback.className = `p3d-thumb-fallback${img.className ? ` ${img.className}` : ''}`;
        fallback.setAttribute('aria-hidden', 'true');
        const glyph = document.createElement('i');
        glyph.className = `ti ${icon}`;
        fallback.appendChild(glyph);
        img.replaceWith(fallback);
    }

    // La carte du fond porté par le select est enfoncée, les autres vides —
    // appelée partout où les contrôles sont (ré)écrits, comme syncPresetUI.
    function syncBasemapGallery() {
        const input = el('p3dBasemap');
        if (!input) return;
        for (const btn of document.querySelectorAll('.p3d-basemap-card')) {
            const pressed = btn.dataset.p3dBasemap === input.value;
            btn.classList.toggle('is-selected', pressed);
            btn.setAttribute('aria-pressed', String(pressed));
        }
        syncBasemapAutoInfo();
    }

    // Indication du fond réellement utilisé quand le réglage est
    // « Automatique » (#p3dBasemapAutoInfo, sous la galerie) : le fond
    // résolu dépend du parcours (resolvedBasemap — la logique géographique
    // n'y est JAMAIS dupliquée) et rien d'autre ne le dit. Ligne discrète,
    // pas une pastille : une deuxième carte enfoncée se lirait comme deux
    // fonds choisis. Masquée dès qu'un fond explicite est choisi, et quand
    // le verdict n'a pas de sens — sans étape comptée (pas de parcours
    // ouvert, parcours de lieux seuls), « automatique » n'est qu'un défaut,
    // pas un choix géographique : afficher « pour ce parcours » serait
    // mensonger.
    function syncBasemapAutoInfo() {
        const box = el('p3dBasemapAutoInfo');
        if (!box) return;
        const wanted = settings().basemap || 'auto';
        const meaningful = countedVerdictStops(data?.timeline?.stops).length > 0;
        if (wanted !== 'auto' || !meaningful) {
            box.hidden = true;
            return;
        }
        const resolved = resolvedBasemap();
        // Noms publics des deux seuls fonds que « automatique » choisit —
        // ceux de la galerie (déjà traduits par le template).
        const name = resolved === 'ignOrtho'
            ? deps.t('Photos aériennes IGN (France)')
            : deps.t('Randonnée (Stadia Outdoors)');
        const text = el('p3dBasemapAutoInfoText');
        if (text) text.textContent = deps.t('Fond utilisé pour ce parcours : ${name}', { name });
        box.hidden = false;
    }

    function syncPresetUI() {
        const match = cameraPresetOf(settings());
        for (const btn of document.querySelectorAll('[data-p3d-preset]')) {
            const pressed = btn.dataset.p3dPreset === match;
            btn.classList.toggle('active', pressed);
            btn.setAttribute('aria-pressed', String(pressed));
        }
        const custom = el('p3dPresetCustom');
        if (custom) custom.hidden = match !== null;
    }

    // Pose les réglages de la caméra (préréglage choisi ou
    // réinitialisation) : écrits dans les contrôles puis relus — la valeur
    // enregistrée est celle du pas du curseur —, en un seul patch, trajectoire
    // reconstruite comme après un ajustement à la main.
    function applyCameraValues(values) {
        // Recette complète (lot 6) : les clés portées par le préréglage —
        // caméra ET ambiance — sont posées dans leurs contrôles puis relues
        // (la valeur enregistrée est celle du pas du curseur), en un seul
        // patch. Les clés absentes de la recette (fond, globe) n'y touchent
        // pas.
        const keys = Object.keys(values).filter((key) => CONTROLS[key]);
        for (const key of keys) {
            const control = CONTROLS[key];
            const input = el(control.id);
            if (!input) continue;
            if (control.kind === 'check') input.checked = values[key] === true;
            else input.value = String(values[key]);
        }
        const patch = {};
        for (const key of keys) {
            patch[key] = readControl(key);
            syncOutput(key);
        }
        save(patch);
        syncPresetUI();
        syncBasemapGallery();
        syncTerrainDependents();
        // L'ambiance vaut en lecture comme au repos : posée tout de suite,
        // la caméra reconstruite ensuite comme pour les réglages à la main.
        if (keys.some((key) => !CAMERA_KEYS.includes(key))) {
            applySettings();
            if (keys.includes('basemap')) syncBasemap();
            if (keys.includes('terrain') || keys.includes('exaggeration')) computeOverview();
            if (keys.includes('lighting') || keys.includes('sky')) lastLightQ = -Infinity;
        }
        rebuildCameraSoon();
    }

    // Réglages qui touchent la carte au repos (la caméra de lecture suit au
    // lot 4).
    function applySettings() {
        if (!survolMap) return;
        const values = settings();
        survolMap.setTerrain(exaggeration());
        survolMap.setHillshade(values.hillshade === true);
        survolMap.setGlobe(values.globe === true);
        survolMap.map.setSky(values.sky === false
            ? { 'atmosphere-blend': 0, 'sky-color': '#000000', 'horizon-color': '#000000', 'fog-color': '#000000', 'fog-ground-blend': 1, 'horizon-fog-blend': 0, 'sky-horizon-blend': 0 }
            : skySpec(null));
    }

    // Réglages contextuels 2D/3D (réorganisation ergonomique, lot 1) : les
    // blocs propres à une vue sont basculés avec elle — caméra (Animation ›
    // Caméra), préparation de l'aperçu (Animation › Rythme) et cartes
    // (Style › Cartes, où les fonds 2D ne pilotent pas la carte 3D affichée).
    // Tous null-safe : les autres modes ne portent pas ces ids.
    const CONTEXT_BLOCKS_3D = ['parcours3dSettings', 'parcours3dPreviewSettings', 'parcours3dMapSettings',
        'parcours3dQuick', 'parcours3dPointsNote', 'parcours3dTrailNote'];
    const CONTEXT_BLOCKS_2D = ['parcoursCamera2dSettings', 'parcours2dMapSettings'];
    // Dernière vue annoncée par `mygcflow:parcours-view` : l'événement ne part
    // qu'à un changement effectif — syncButton est aussi appelée en l'état
    // (échec d'entrée, bind initial).
    let viewAnnounced = active;

    // État « ouverture en cours » d'une commande de la vue 3D (le segment
    // 3D du sélecteur de la barre d'outils comme celui de la bascule posée
    // sur la carte) : spinner à la place de l'icône et aria-busy le temps
    // de l'entrée — le clic est vu pris en compte dès le déclenchement.
    function syncOpeningButton(button) {
        if (!button) return;
        const icon = button.querySelector('.ti-mountain');
        let wheel = button.querySelector('.parcours-3d-opening-wheel');
        if (opening) {
            button.setAttribute('aria-busy', 'true');
            if (icon) icon.classList.add('d-none');
            if (!wheel) {
                wheel = document.createElement('span');
                wheel.className = 'spinner-border spinner-border-sm parcours-3d-opening-wheel';
                wheel.setAttribute('aria-hidden', 'true');
                if (icon) icon.after(wheel);
                else button.prepend(wheel);
            }
        } else {
            button.removeAttribute('aria-busy');
            if (icon) icon.classList.remove('d-none');
            wheel?.remove();
        }
    }

    // Les deux commandes de la vue (lot 9) : le sélecteur segmenté de la
    // barre d'outils — commande principale — et la pilule posée sur la
    // carte, sa commande de proximité (seule accessible en plein écran).
    function viewSwitches() {
        return [el('parcoursViewSwitchToolbar'), el('parcoursViewSwitch')].filter(Boolean);
    }

    function syncButton() {
        for (const viewSwitch of viewSwitches()) {
            viewSwitch.classList.toggle('is-3d', active);
            for (const option of viewSwitch.querySelectorAll('[data-view3d]')) {
                option.setAttribute('aria-pressed', String((option.dataset.view3d === 'true') === active));
            }
            syncOpeningButton(viewSwitch.querySelector('[data-view3d="true"]'));
        }
        for (const id of CONTEXT_BLOCKS_3D) {
            const block = el(id);
            if (block) block.hidden = !active;
        }
        for (const id of CONTEXT_BLOCKS_2D) {
            const block = el(id);
            if (block) block.hidden = active;
        }
        // Vue portée par <body> : les marqueurs « propre à la 2D » posés à
        // côté des réglages non repris par la 3D (points vectoriels, effets
        // à l'arrivée…) sont purement CSS — pas de boucle sur eux ici.
        document.body.classList.toggle('parcours-view-3d', active);
        // « Par type de cache » est une option de liste déroulante, impossible
        // à badger : elle porte la mention dans son libellé le temps de la
        // vue (le libellé d'origine est conservé pour le retour en 2D).
        const typeOption = document.querySelector('#parcoursStyleColorBy option[value="type"]');
        if (typeOption) {
            if (!typeOption.dataset.p3dBaseText) typeOption.dataset.p3dBaseText = typeOption.textContent;
            // Hors du template literal : pybabel n'y extrait pas les t(…).
            const suffix = deps.t('non repris en 3D');
            typeOption.textContent = active
                ? `${typeOption.dataset.p3dBaseText} (${suffix})`
                : typeOption.dataset.p3dBaseText;
        }
        // Changement effectif de vue : ui.js en profite pour refléter le mode
        // d'export réel (la vue 3D impose le rendu image par image).
        if (viewAnnounced !== active) {
            viewAnnounced = active;
            document.dispatchEvent(new CustomEvent('mygcflow:parcours-view', { detail: { view3d: active } }));
        }
        syncRealignButton();
    }

    // Accès rapide posé sur la carte : chaque entrée ouvre l'onglet où vit
    // réellement la famille de réglages (réorganisation du lot 1), l'amène à
    // l'écran et la signale ~2 s. C'est une navigation guidée, pas une
    // duplication des contrôles — leurs ids et leur sauvegarde restent uniques.
    const QUICK_TARGETS = {
        map: {
            main: '#mainTabs a[href="#style"]', tab: 'a[href="#tabMap"]',
            target: 'parcours3dMapSettings',
        },
        camera: {
            main: '#mainTabs a[href="#animation"]', tab: '#cameraConfigTab',
            target: 'parcours3dSettings',
        },
        preview: {
            main: '#mainTabs a[href="#animation"]', tab: '#animationConfigTab',
            target: 'parcours3dPreviewSettings',
        },
        export: {
            main: '#mainTabs a[href="#animation"]', tab: '#recordingConfigTab',
            target: 'recordForcedImagesNotice',
        },
    };

    // Dernière navigation demandée : deux entrées cliquées à la suite ne
    // doivent pas flasher une cible depuis lors abandonnée.
    let quickTargetSeq = 0;

    function showQuickTarget(name) {
        const spec = QUICK_TARGETS[name];
        if (!spec) return;
        const seq = ++quickTargetSeq;
        deps.showBsTab?.(document.querySelector(spec.main));
        deps.showBsTab?.(document.querySelector(spec.tab));
        // Fondu Bootstrap (~150 ms) : le déplacement et le flash attendent
        // que le panneau soit réellement visible.
        setTimeout(() => {
            if (!active || seq !== quickTargetSeq) return;
            const target = el(spec.target);
            if (!target) return;
            target.scrollIntoView({ block: 'center' });
            target.classList.add('gc-control-flash');
            setTimeout(() => target.classList.remove('gc-control-flash'), 2000);
            const focusable = target.querySelector?.('select, input, button, [tabindex]');
            if (focusable) focusable.focus({ preventScroll: true });
            else {
                // Cible non interactive (notice de l'export) : le focus suit
                // quand même la navigation, sans entrer dans la tabulation.
                target.tabIndex = -1;
                target.focus({ preventScroll: true });
            }
        }, 250);
    }

    // Vignettes animées des préréglages (lot 8c) : l'animation est un décor.
    // Sous réduction de mouvement, l'image fixe `-still` la remplace d'office ;
    // le bouton discret du libellé « Style de survol » permet en outre de les
    // figer ou de les reprendre à la main — un choix explicite prime alors sur
    // la préférence système. État de session seulement, jamais persisté.
    function bindPresetThumbsToggle() {
        const btn = el('p3dPresetThumbsToggle');
        const imgs = [...document.querySelectorAll('.p3d-preset-thumb img')];
        if (!btn || !imgs.length) return;
        const media = window.matchMedia('(prefers-reduced-motion: reduce)');
        // null = suivre la préférence système ; true/false = choix explicite.
        let manual = null;
        const apply = () => {
            const still = manual === null ? media.matches : manual;
            for (const img of imgs) {
                if (!img.dataset.animatedSrc) img.dataset.animatedSrc = img.getAttribute('src') || '';
                const animated = img.dataset.animatedSrc;
                if (!animated) continue;
                img.src = still ? animated.replace(/\.webp$/, '-still.webp') : animated;
            }
            btn.setAttribute('aria-pressed', String(still));
            // Hors template literals : pybabel n'y extrait pas les t(…).
            const label = still
                ? deps.t("Reprendre l'animation des vignettes de styles")
                : deps.t("Suspendre l'animation des vignettes de styles");
            btn.setAttribute('aria-label', label);
            btn.setAttribute('title', label);
            const icon = btn.querySelector('.ti');
            if (icon) icon.className = still ? 'ti ti-player-play' : 'ti ti-player-pause';
        };
        btn.addEventListener('click', (event) => {
            blurForPointer(event);
            const shown = manual === null ? media.matches : manual;
            manual = !shown;
            apply();
        });
        media.addEventListener('change', apply);
        apply();
    }

    // Clic souris seulement : retirer le focus après activation évite un
    // ring persistant disgracieux — mais à l'activation clavier (detail 0)
    // le focus DOIT rester sur la commande, sinon l'utilisateur perd sa
    // place dans la tabulation et doit tout reparcourir (audit 8C.5).
    function blurForPointer(event, node = event.currentTarget) {
        if (event.detail > 0) node.blur();
    }

    // Lecture en cours (pause comprise, enregistrement inclus — l'état
    // « running » couvre les deux) : le sélecteur de la barre d'outils est
    // désactivé — changer de vue en cours de lecture n'est pas un geste
    // prévu. Il reste visible à sa place, contrairement à la pilule qui
    // sort de la carte : elle serait filmée dans la vidéo, la barre
    // d'outils ne l'est jamais, et le masquer ferait sauter la mise en
    // page. Reflété de #controlBar[data-playback-state], même source que
    // les autres commandes désactivées en lecture.
    function syncToolbarSwitchPlayback() {
        const toolbar = el('parcoursViewSwitchToolbar');
        if (!toolbar) return;
        const running = lookPlaybackRunning();
        toolbar.classList.toggle('is-playback-disabled', running);
        for (const option of toolbar.querySelectorAll('[data-view3d]')) {
            if (running) option.setAttribute('aria-disabled', 'true');
            else option.removeAttribute('aria-disabled');
        }
    }

    function bind() {
        // Enregistrement en cours : la composition des images dépend de la
        // présence stable de la carte 3D — entrer ou sortir en cours de
        // capture filmerait une vidéo incohérente.
        const requestView = (want3d) => {
            if (want3d === active) return;
            // Ouverture en cours : toute bascule est ignorée, l'ouverture se
            // termine — quitter en pleine construction laisserait une carte
            // à moitié posée. (Un second clic sur la vue demandée ne
            // doublerait de toute façon rien : enter() retourne la promesse
            // en vol — mais il réécrirait la préférence pour rien.)
            if (opening) return;
            if (deps.isRecording?.()) {
                showToast(deps.t('Impossible de changer de vue pendant un enregistrement.'), 'warning', deps.t('Vue 3D'), 5000);
                return;
            }
            // Lecture en cours : les commandes sont désactivées — le clic
            // (souris forcée, clavier sur un contrôle aria-disabled, qui ne
            // bloque pas l'activation) est ignoré silencieusement.
            if (lookPlaybackRunning()) return;
            void setEnabled(want3d);
        };
        // Un segment par vue, même voie sur les deux commandes : le
        // sélecteur de la barre d'outils et la pilule posée sur la carte.
        for (const viewSwitch of viewSwitches()) {
            viewSwitch.addEventListener('click', (event) => {
                const option = event.target.closest('[data-view3d]');
                if (!option) return;
                blurForPointer(event, option);
                requestView(option.dataset.view3d === 'true');
            });
        }
        // Désactivation du sélecteur de la barre d'outils pendant la
        // lecture : #controlBar porte l'état, comme pour les interactions
        // du regard (bindLook). Posé tout de suite pour l'état courant.
        const playbackBar = document.getElementById('controlBar');
        if (playbackBar) {
            new MutationObserver(syncToolbarSwitchPlayback)
                .observe(playbackBar, { attributes: true, attributeFilter: ['data-playback-state'] });
        }
        syncToolbarSwitchPlayback();
        // Accès rapide aux réglages de la vue : navigation vers leur famille,
        // jamais pendant l'enregistrement (la pilule entière est alors cachée).
        for (const item of document.querySelectorAll('[data-p3d-quick]')) {
            item.addEventListener('click', (event) => {
                blurForPointer(event);
                showQuickTarget(item.dataset.p3dQuick);
            });
        }
        // Préréglages de la caméra : un point de départ posé d'un clic — rien
        // de verrouillé, tout ajustement à la main donne « Personnalisé ».
        for (const btn of document.querySelectorAll('[data-p3d-preset]')) {
            btn.addEventListener('click', (event) => {
                blurForPointer(event);
                const preset = CAMERA_PRESETS[btn.dataset.p3dPreset];
                if (preset) applyCameraValues(preset);
            });
        }
        // « Valeurs d'usine » de la caméra : les quatre réglages de la
        // caméra seulement (CAMERA_KEYS) — l'ambiance et les cartes, réglées
        // dans Style › Cartes, ne sont pas touchées.
        el('btnP3dCameraReset')?.addEventListener('click', (event) => {
            blurForPointer(event);
            applyCameraValues(factoryValues(CAMERA_KEYS));
        });
        // « Valeurs d'usine » de l'ambiance (Style › Cartes) : relief,
        // intensité, ombrage, ciel et éclairage — ni la caméra ni le fond
        // de carte.
        el('btnP3dAmbianceReset')?.addEventListener('click', (event) => {
            blurForPointer(event);
            applyCameraValues(factoryValues(AMBIANCE_KEYS));
        });
        // Remise au relief naturel ×1 (lot 8C.4) : la SEULE intensité —
        // jamais les autres clés, contrairement à « Valeurs d'usine ».
        // Passage par la voie normale (valeur du curseur puis événement
        // input, comme un réglage à la main) : enregistrement temporisé,
        // surcharges du parcours et état dérivé des préréglages suivent
        // sans rien de spécial. Sans effet — et le bouton est alors
        // désactivé — quand la valeur est déjà ×1 ou le relief coupé.
        el('btnP3dExaggerationReset')?.addEventListener('click', (event) => {
            blurForPointer(event);
            const input = el('p3dExaggeration');
            if (!input || input.disabled || Number(input.value) === 1) return;
            input.value = '1';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            // Le bouton se désactive en revenant au neutre : un contrôle
            // désactivé perd le focus, qui tomberait sur <body> — à
            // l'activation clavier il passe au curseur dont la remise
            // n'est que le raccourci (audit 8C.5).
            if (event.detail === 0) input.focus();
        });
        // Galerie des fonds : la carte écrit le select masqué et émet son
        // change — la chaîne de réglage (save, syncBasemap, préréglages) est
        // celle du réglage à la main, la carte ne double rien.
        for (const btn of document.querySelectorAll('.p3d-basemap-card')) {
            btn.addEventListener('click', (event) => {
                blurForPointer(event);
                const input = el('p3dBasemap');
                if (!input || input.value === btn.dataset.p3dBasemap) return;
                input.value = btn.dataset.p3dBasemap;
                input.dispatchEvent(new Event('change'));
            });
        }
        // « Suivre les réglages globaux » : toutes les clés artistiques sont
        // posées aux valeurs du défaut global courant — revenues exactement
        // au défaut, elles sont retirées des surcharges par save(), qui se
        // vide donc entièrement ; contrôles, carte et caméra suivent comme
        // après un réglage à la main. L'action ne touche JAMAIS la
        // préférence globale — seules les surcharges du parcours.
        for (const btn of document.querySelectorAll('.p3d-follow-global')) {
            btn.addEventListener('click', (event) => {
                blurForPointer(event);
                // Une clé jamais écrite dans la préférence vaut son défaut
                // d'usine — le bloc serveur est normalisé complet, mais le
                // miroir se construit prudemment comme à la lecture.
                const global = { basemap: 'auto', globe: false, ...CAMERA_SETTING_DEFAULTS, ...globalSettings() };
                applyCameraValues(Object.fromEntries(ARTISTIC_KEYS.map((key) => [key, global[key]])));
                showToast(deps.t('Ce parcours suit à nouveau les réglages globaux.'), 'success', deps.t('Vue 3D'));
                // Le bouton se masque une fois les surcharges effacées :
                // à l'activation clavier, le focus se reporte sur le
                // bouton voisin de la rangée au lieu de choir sur <body>.
                if (event.detail === 0) {
                    const sibling = btn.parentElement?.querySelector('.btn:not(.p3d-follow-global)');
                    if (sibling && !sibling.disabled) sibling.focus();
                }
            });
        }
        // Réalignement du regard : doublon visible du double-clic.
        el('btnParcours3dRealign')?.addEventListener('click', (event) => {
            blurForPointer(event);
            realignLook();
        });
        el('btnParcours3dLookExportRealign')?.addEventListener('click', (event) => {
            blurForPointer(event);
            realignLook();
        });
        composeBasemapThumbs();
        bindPresetThumbsToggle();
        showSettings();
        for (const [key, control] of Object.entries(CONTROLS)) {
            const input = el(control.id);
            if (!input) continue;
            input.addEventListener(control.kind === 'number' ? 'input' : 'change', () => {
                syncOutput(key);
                save({ [key]: readControl(key) });
                // Ajustement à la main : l'état des préréglages est dérivé —
                // il suit toute valeur qui s'écarte des leurs.
                syncPresetUI();
        syncBasemapGallery();
                // Relief coupé ou rallumé à la main : l'intensité suit —
                // avant le garde-fou de la carte, l'état du contrôle ne
                // dépend que de la case.
                syncTerrainDependents();
                if (!survolMap) return;
                if (key === 'basemap') syncBasemap();
                else if (key === 'terrain' || key === 'exaggeration') {
                    applySettings();
                    computeOverview();
                    rebuildCameraSoon();
                } else if (['pitch', 'zoom', 'auto_zoom', 'orientation', 'smoothness'].includes(key)) {
                    rebuildCameraSoon();
                } else if (key === 'globe' || key === 'hillshade') {
                    // Visibilité d'un calque, indépendante de la pose : elle
                    // vaut en lecture comme au repos — hillshade n'avait pas
                    // de branche et n'était appliqué qu'au prochain autre
                    // réglage ou à la réouverture de la vue (constat
                    // 2026-12-20).
                    applySettings();
                } else if (key === 'sky' || key === 'lighting') {
                    lastLightQ = -Infinity;
                    if (lastFrame) reposeLast();
                    else applySettings();
                }
            });
        }
        syncFollowGlobalUI();
        syncButton();
    }

    // Relevé courant du diagnostic d'export. Les compteurs de tuiles sont
    // ceux de la pose affichée : ils annoncent l'état du service et du réseau,
    // pas une analyse préventive de toute la trajectoire (l'export, lui,
    // attendra chaque pose).
    function exportDiagnostic() {
        if (!active || !survolMap || !data) return null;
        const errored = (source) => (survolMap.erroredTiles()[source] || []).length;
        const terrainOn = exaggeration() > 0;
        const probing = terrainOn && Boolean(data.elevations)
            && terrainCeiling?.key !== terrainKey() && !terrainProbeError;
        return {
            basemap: {
                missing: survolMap.uncoveredTiles('basemap', { includeErrored: true }),
                errored: errored('basemap'),
            },
            terrain: {
                enabled: terrainOn,
                missing: terrainOn ? survolMap.uncoveredTiles('dem', { includeErrored: true }) : 0,
                errored: terrainOn ? errored('dem') : 0,
            },
            elevations: {
                loading: !data.elevations && !data.elevationError,
                error: data.elevationError || null,
                unknown: data.elevationStats?.unknown || 0,
                total: data.elevationStats?.total || 0,
            },
            trajectory: {
                ready: Boolean(camera) && Boolean(data.elevations)
                    && (!terrainOn || terrainCeiling?.key === terrainKey()),
                pending: !data.elevations || probing,
                error: terrainProbeError,
            },
            estimatedLegs: data.timeline.legs.filter(isEstimatedLeg).length,
        };
    }

    return {
        bind,
        enter,
        exit,
        setEnabled,
        exportDiagnostic,
        setParcoursOverrides,
        active: () => active,
        frame,
        rest,
        captureReady,
        attributionText,
        // Projection de la carte 3D pour les calques 2D de la page : [lon,
        // lat] → [x, y] en px CSS du viewport (relief compris), ou null hors
        // vue 3D.
        projector() {
            if (!active || !survolMap) return null;
            const map = survolMap.map;
            return (lonLat) => {
                const p = map.project(lonLat);
                return Number.isFinite(p?.x) && Number.isFinite(p?.y) ? [p.x, p.y] : null;
            };
        },
        playbackRate,
        prepare,
        // Clic en vue 3D : l'étape rendue sous le pixel (hit-test de ce qui
        // est dessiné, relief compris — marqueurs numérotés ou disques), avec
        // sa clé et sa projection — ou null.
        stopAt(pixel) {
            if (!active || !survolMap || !data) return null;
            const pad = 6;
            const features = survolMap.map.queryRenderedFeatures(
                [[pixel[0] - pad, pixel[1] - pad], [pixel[0] + pad, pixel[1] + pad]],
                { layers: ['stops', 'stop-numbers'] },
            );
            const key = features?.[0]?.properties?.key;
            if (!key) return null;
            const stop = data.timeline.stops.find((s) => s.key === key);
            if (!stop) return null;
            const p = survolMap.map.project([stop.lon, stop.lat]);
            if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return null;
            return { key, lonlat: [stop.lon, stop.lat], px: [p.x, p.y] };
        },
        // Position [lon, lat] sous un pixel du viewport, en vue 3D : lue sur
        // la carte MapLibre (relief rendu compris — `unproject` consulte le
        // terrain), jamais dans la vue OpenLayers, masquée et désalignée de
        // la caméra 3D (un lieu posé par clic atterrissait n'importe où).
        // null hors vue 3D ou hors du sol (ciel). Longitude ramenée à ±180 :
        // la chronologie 3D est déroulée à l'antiméridien.
        lonLatAt(pixel) {
            if (!active || !survolMap) return null;
            const ll = survolMap.map.unproject(pixel);
            if (!Number.isFinite(ll?.lng) || !Number.isFinite(ll?.lat)) return null;
            return [((ll.lng + 540) % 360) - 180, ll.lat];
        },
        // Bulle ouverte sur l'étape à [lon, lat] : sa projection est suivie
        // aux mouvements de la caméra (trackPopupAnchor, abonné à la carte).
        setPopupAnchor(lonlat) {
            popupAnchor = lonlat;
        },
        // Crochet `beforePlay` : la préparation si elle est demandée. Sans
        // elle, au moins les altitudes du trait — une lecture lancée sitôt
        // la vue ouverte filmerait sinon la caméra au niveau de la mer,
        // puis son saut à leur arrivée. Une fois résolue, l'attente est
        // sans coût ; un échec laisse la lecture démarrer en mode dégradé.
        beforePlay() {
            if (!active) return null;
            return prepare();
        },
        // Vue 3D retenue (préférence) : rétablie au chargement de la page.
        restore() {
            if (settings().enabled === true && !active) void setEnabled(true);
        },
        // La chronologie ou le style de la page a changé.
        timelineChanged() {
            if (active) void refreshData();
        },
        styleChanged() {
            if (active) refreshStyle();
        },
        // Relevé pour les tests (getParcoursSnapshot().view3d).
        snapshot() {
            const map = survolMap?.map;
            const olMap = deps.getMap();
            return {
                lightClock: lastLightClock,
                active,
                // Ouverture en cours (lot 8C.2) : spinner sur les commandes,
                // indication flottante programmée.
                entering: opening,
                loaded: Boolean(window.maplibregl),
                basemap: data || active ? resolvedBasemap() : null,
                // Fond réellement posé sur la carte, lu dans sa source
                // (vérité terrain, clé d'API masquée) : `basemap` est le
                // fond RÉSOLU (réglage + étapes) — une divergence des deux
                // est un bogue d'application, pas un choix.
                basemapTiles: map?.getSource('basemap')?.tiles?.[0]?.split('?api_key=')[0] ?? null,
                stops: data?.stops.length ?? 0,
                labels: data?.stops.map((s) => s.label) ?? [],
                trailPoints: data?.trail.points.length ?? 0,
                elevations: Boolean(data?.elevations),
                terrain: Boolean(map?.getTerrain()),
                // Visibilité réelle du calque d'ombrage (vérité terrain) :
                // une divergence avec le réglage est un bogue d'application.
                hillshade: map?.getLayer('hillshade') ? map.getLayoutProperty('hillshade', 'visibility') : null,
                camera: map ? { center: map.getCenter().toArray(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() } : null,
                // Épaisseur, opacité et taille réellement posées sur les
                // calques (lot 5) — une divergence avec le style est un
                // bogue d'application.
                appearance: map?.getLayer('done') ? {
                    width: map.getPaintProperty('done', 'line-width'),
                    opacity: map.getPaintProperty('done', 'line-opacity'),
                    stopRadius: map.getPaintProperty('stops', 'circle-radius'),
                    iconSize: map.getLayoutProperty('stop-numbers', 'icon-size'),
                    plan: map.getLayoutProperty('route', 'visibility'),
                    planDash: map.getPaintProperty('route', 'line-dasharray') ?? null,
                    planOpacity: map.getPaintProperty('route', 'line-opacity'),
                } : null,
                quality: map ? { ratio: map.getPixelRatio(), screen: qualityScreen || null, fps: qualityAdapter?.fps() ?? null } : null,
                canvas: map ? { width: map.getCanvas().width, height: map.getCanvas().height, cssWidth: map.getCanvas().clientWidth, cssHeight: map.getCanvas().clientHeight } : null,
                olVisibleLayers: olMap ? olMap.getLayers().getArray().filter((l) => l.getVisible()).length : null,
                // Couches visibles SANS la marque `survol3dKeep` — l'invariant
                // de la vue : zéro (les gardées sont la lecture et le plan,
                // ce dernier pour l'aperçu des fiches au repos).
                olVisibleUnkeptLayers: olMap ? olMap.getLayers().getArray().filter((l) => l.getVisible() && !l.get('survol3dKeep')).length : null,
                olActiveInteractions: olMap ? olMap.getInteractions().getArray().filter((i) => i.getActive()).length : null,
                hostFirst: Boolean(host && host.parentElement?.firstElementChild === host),
                playing: Boolean(lastFrame),
                look: { ...look },
                lookFrame,
                lookGuard,
                q: lastFrame?.q ?? null,
                progress: progressShown,
                reachedShown,
                currentShown,
                stopsPlaying,
                // Segments estimés actuellement peints en pointillés (lot 5).
                estimated: estState ? estState.features.length : 0,
                // Pictogrammes des caches (lot 6) : étapes portant une clé de
                // sprite, et feuille du thème arrivée ou non.
                icons: data?.stops.filter((s) => s.spriteKey).length ?? 0,
                // Points vectoriels du thème : étapes portant une forme.
                vectors: data?.stops.filter((s) => s.vector).length ?? 0,
                // Étapes portant une mise en avant PF/DNF effective (lot 6).
                emphasized: data?.stops.filter((s) => s.emphasis?.length).length ?? 0,
                emphasisKinds: data?.stops.map((s) => (s.emphasis || []).map((e) => e.kind).join('+') || null) ?? [],
                iconKeys: data?.stops.map((s) => s.spriteKey ?? null) ?? [],
                // Ids réellement posés dans la source MapLibre — vérité
                // terrain de la feuille/case cuite, relevé de test.
                iconImageIds: survolMap?.stopImageIds() ?? [],
                spriteReady: survolMap?.spriteReady() ?? null,
                // Étapes passées atténuées (vérité terrain, lot 5) — lecture
                // des états de features, coûteux : relevé de test seulement.
                dimmed: map?.getSource('stops') && data
                    ? data.timeline.stops.filter((_, i) => map.getFeatureState({ source: 'stops', id: i })?.dim === true).length
                    : null,
                head: headShown,
                headPx: map && headShown ? map.project(headShown) : null,
                // Étapes projetées sur la carte 3D (px CSS), relief compris.
                stopPx: map && data ? data.timeline.stops.map((stop) => { const p = map.project([stop.lon, stop.lat]); return [p.x, p.y]; }) : null,
                // Leurs positions [lon, lat], dans le même ordre.
                stopLonLat: data ? data.timeline.stops.map((stop) => [stop.lon, stop.lat]) : null,
                centerPx: map ? map.project(map.getCenter()) : null,
                clearance: survolMap?.cameraClearance() ?? null,
                rate,
                heldSeconds,
                stallSince,
                stallShown,
                preparing,
                preparation,
                prepareRuns,
                terrainCamera: terrainCeiling ? { lowered: terrainCeiling.lowered, minPitch: terrainCeiling.minPitch, current: terrainCeiling.key === terrainKey(), probed: Boolean(terrainCeiling.values) } : null,
                // Tuiles raster en erreur encore requises à l'écran — la
                // capture les retente, un nombre durablement non nul est un
                // signe de panne.
                tilesErrored: survolMap ? Object.values(survolMap.erroredTiles()).reduce((n, ids) => n + ids.length, 0) : 0,
                msPerQuantum: data?.source.msPerQuantum ?? null,
                // Couleurs du trait par trajet ou tronçon (journée, mode,
                // température), null : une seule ; nombre de seuils du dégradé.
                trailColors: trailStopsShown ? [...new Set(trailStopsShown.map((s) => s.color))] : null,
                trailStopCount: trailStopsShown?.length ?? 0,
                projection: map?.getProjection?.()?.type ?? null,
                error,
            };
        },
    };
}
