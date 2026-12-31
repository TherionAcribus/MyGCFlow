// Plan du parcours au repos (couche `parcours`, z 1060) : étapes reliées
// par journée, traces GPS, point provisoire de la pose de lieu ; piles des
// étapes recouvertes (éventail au clic), lien liste ↔ carte (halo, lignes
// surlignées), glisser des repères armés par « Déplacer » de leur bulle
// (lieu, base, étape → ajustement), bulle
// d'actions au clic (dont « Parking » d'une cache : parking en boucle posé
// à côté, armé pour le glisser) et menu « Poser un lieu » au clic droit ; points de
// passage des trajets (glisser le tracé pour en poser un, glisser un point
// pour le déplacer, clic pour le retirer).
//
// La couche et son état (piles, éventail, survol, glisser) vivent ici ;
// peintures partagées via `paints` (parcours_paints.mjs), moteur et entrées
// par `getState()`, gestes (ajustements, lieux, pose) injectés — pas
// d'import de parcours_data.js.
import { hideToast, showConfirmation, showToast, t } from './notifications.js';
import { KIND_BASE, KIND_CACHE, KIND_PLACE, PARKING_CATEGORY, PARKING_SAME_SPOT_M, forcedLegMode, isCountedStop, isDerivedStop, legOverrideKey, minutesToTime } from './parcours_reconstruct.mjs';
import { suggestParkingsForStops } from './parcours_parkings.mjs';
import { nightOverrideKey } from './parcours_modes.mjs';
import { flightArc } from './parcours_arc.mjs';
import { isFlight, pairTravelMode } from './parcours_timeline.mjs';
import { fillStopDetail, formatDay, stopFacts, stopLabel, stopTime } from './parcours_labels.mjs';
import { STACK_DISTANCE, fanOffsets, stackLabel, stackStops } from './parcours_stack.mjs';
import { parcoursExtent, parcoursStops } from './parcours_model.mjs';
import { infoEnabled, infoFilterPass } from './parcours_info.mjs';
import { PARCOURS_EMPHASIS_KINDS, stopEmphasisKinds } from './parcours_style.mjs';
import { buildPlannedFeatures, buildTrackFeatures } from './parcours_plan_features.mjs';
import { viaLink } from './parcours_routing.mjs';
import { MAX_VIA_POINTS, appendDrawnVia } from './parcours_via.mjs';
import { clipSegments, nearestTime } from './parcours_track_trim.mjs';

const el = (id) => document.getElementById(id);

const LAYER_Z_INDEX = 1060;
const FIT_MAX_ZOOM = 16;

// « Ajouter un parking » d'une cache : repère posé à PARKING_OFFSET_PX de la
// cache au zoom courant, borné au sol entre MIN et MAX mètres (vue trop
// éloignée : la carte zoome pour que l'écart reste visible). Le minimum
// dépasse PARKING_SAME_SPOT_M : plus près, la cache serait « au parking »
// et la boucle n'aurait pas de retour avant que le repère soit glissé.
const PARKING_OFFSET_PX = 44;
const PARKING_OFFSET_MIN_M = PARKING_SAME_SPOT_M + 15;
const PARKING_OFFSET_MAX_M = 150;

// deps : { getState, paints, stackItem, placeForm, stopByKey, placeOf,
//   button, pinnedTimeOf, pinStopTime, excludeStop, saveOverrides, placeById,
//   updatePlace, pushHistory, deletePlace, createPlace, openStopDetails,
//   closeDetailsExcept, adjustmentsLocked, getMap, hidePopup, showPopup,
//   showDataTab, drawInfoLabels, drawInfoFixedPreview, legPathOf,
//   trackPathOf, legViaOf, viaAutoLines, parkingSuggestions, pickStopRow }
export function createParcoursPlan(deps) {
    const S = () => deps.getState();
    const paints = deps.paints;
    const placeForm = deps.placeForm;

    let parcoursLayer = null;

    // Lien liste ↔ carte : survoler un point du plan surligne sa ligne dans
    // la liste ; le survol d'une ligne met le point en évidence (halo) via
    // `setHoveredStop`. Agir depuis la carte, au repos :
    // - clic sur une étape : bulle d'actions (moteur › popupAt, bulle de
    //   mapgl.js), sa ligne mise en avant et amenée dans la liste
    //   (`pickStopRow`) ;
    // - glisser un lieu, une base ou une étape armés par « Déplacer », ou le
    //   point provisoire de la pose ;
    // - clic droit : la bulle de l'étape, ou « Poser un lieu / une base
    //   ici ».
    let dragging = false;         // un repère est en train d'être glissé
    let hoverBound = false;
    let hoveredFeature = null;    // point du plan mis en évidence par la liste
    let hoveredStop = null;       // étape de la ligne survolée (la pile qui la porte suit le zoom)
    let mapHoverRows = [];        // lignes de la liste mises en évidence par la carte
    let selectedKeys = new Set(); // étapes sélectionnées dans la liste (halo)

    // Au repos, les étapes comptées d'une même journée qui se recouvrent au
    // zoom courant forment une pile (parcours_stack.mjs) : la première étape
    // en porte le libellé (`stackKeys`, `stackLabel`), les autres sont
    // cachées (`stacked`). Un clic l'écarte en éventail (`fan`) : features
    // `fan` (une par étape, cliquables : bulle), `fanline`, `fancenter`,
    // retirées à la fermeture (clic ailleurs, Échap, zoom, plan refait).
    let stackResolution = null;
    let fan = null;               // { repKey, keys } de la pile ouverte

    function ensureLayer() {
        const map = deps.getMap();
        if (!map) return null;
        if (!parcoursLayer) {
            parcoursLayer = new ol.layer.Vector({
                source: new ol.source.Vector(),
                zIndex: LAYER_Z_INDEX,
                style: (feature) => {
                    // Vue 3D : étapes, trajets et piles sont rendus par la
                    // carte 3D — la couche ne porte plus que l'aperçu des
                    // fiches de son postrender (lot 5).
                    if (deps.is3d?.() === true) return null;
                    const role = feature.get('role');
                    if (role === 'track') return paints.trackStyle;
                    if (role === 'planned') return plannedStyle();
                    if (role === 'line') {
                        const base = paints.lineStyle(paints.dayIndexes().byDate.get(feature.get('date')) ?? 0, feature.get('mode') ?? feature.get('temp'));
                        const focus = legFocusStyles(feature);
                        if (!focus) return base;
                        return base ? [base, ...focus] : focus;
                    }
                    if (role === 'via') return viaStyle(feature.get('straight') ? 'viaLine' : 'via');
                    if (role === 'parkingSuggest') return paints.parkingSuggestStyle();
                    if (role === 'trimTrack' || role === 'trimSel') return trimStyle(role);
                    if (role === 'viaGhost' || role === 'viaRubber') return viaStyle(role);
                    if (role === 'fan') return paints.fanStopStyle(feature);
                    if (role === 'fanline') return paints.fanLineStyle();
                    if (role === 'fancenter') return paints.fanCenterStyle();
                    if (role === 'draft') {
                        const kind = feature.get('kind');
                        return [paints.haloStyle(true), paints.placeStyle(kind, paints.featureIconClass(feature))];
                    }
                    return paints.pointStyle(feature);
                },
            });
            parcoursLayer.set('name', 'parcours');
            // Gardée visible en vue 3D pour l'aperçu des fiches au repos —
            // ses géographies y sont neutralisées par le style ci-dessus.
            parcoursLayer.set('survol3dKeep', true);
            parcoursLayer.on('postrender', drawRestInfo);
        }
        if (!map.getLayers().getArray().includes(parcoursLayer)) map.addLayer(parcoursLayer);
        bindMapLink(map);
        return parcoursLayer;
    }

    function planFeatureAt(map, pixel, roles = ['stop']) {
        return map.forEachFeatureAtPixel(pixel,
            (f) => (roles.includes(f.get('role')) ? f : null),
            { layerFilter: (layer) => layer === parcoursLayer, hitTolerance: 5 });
    }

    // Déplacer une étape ou un lieu est rare, et un glisser involontaire
    // (en voulant déplacer la carte ou cliquer) le déplaçait : seul le repère
    // « armé » par « Déplacer » de sa bulle se glisse, le temps d'un geste
    // (Échap ou un clic ailleurs l'annule). Le point provisoire de la pose,
    // lui, se glisse toujours : le placer est le but du formulaire.
    let armed = null;             // { key, placeId } du repère à déplacer
    let armedToast = null;

    function isArmedFeature(feature) {
        if (!armed) return false;
        const role = feature.get('role');
        if (role !== 'stop' && role !== 'fan') return false;
        return armed.placeId != null ? feature.get('placeId') === armed.placeId : feature.get('key') === armed.key;
    }

    function markArmed() {
        for (const f of parcoursLayer?.getSource().getFeatures() || []) {
            const moving = isArmedFeature(f);
            if (!!f.get('moving') !== moving) f.set('moving', moving, true);
        }
        parcoursLayer?.changed();
    }

    function armMove(stop, place) {
        armed = { key: stop.key, placeId: place?.id ?? stop.placeId ?? null };
        markArmed();
        if (armedToast) hideToast(armedToast);
        armedToast = showToast(place
            ? t('Glissez le repère à sa nouvelle place (Échap pour annuler).')
            : t('Glissez l’étape à sa nouvelle place (Échap pour annuler).'), 'info', '', 8000);
    }

    function disarmMove() {
        if (!armed) return;
        armed = null;
        if (armedToast) hideToast(armedToast);
        armedToast = null;
        markArmed();
    }

    function isDraggable(feature) {
        const role = feature.get('role');
        if (role === 'draft') return true;
        // Point de passage d'un trajet : toujours glissable au repos.
        if (role === 'via') return canEditLegs();
        if (!isArmedFeature(feature)) return false;
        // Étape comptée (lot 15) : seule, ou sortie de sa pile par
        // l'éventail.
        if (role === 'fan') return true;
        const kind = feature.get('kind');
        if (kind === KIND_PLACE || kind === KIND_BASE) return feature.get('placeId') != null;
        return (feature.get('stackKeys')?.length || 0) < 2;
    }

    function bindMapLink(map) {
        if (hoverBound) return;
        hoverBound = true;
        map.on('pointermove', (event) => {
            if (event.dragging || dragging) return;
            const feature = planFeatureAt(map, event.pixel, ['stop', 'draft', 'fan', 'via', 'parkingSuggest']);
            const role = feature?.get('role');
            // Tracé d'un trajet : se glisse pour poser un point de passage.
            const leg = !feature && !stopPick && canEditLegs() ? legAtPixel(map, event.pixel) : null;
            // Trajet visé (son tracé, ou l'un de ses points de passage) : mis
            // en évidence sur le plan et dans la liste avant même le glisser.
            const legKey = leg?.key ?? (role === 'via' && canEditLegs() ? feature.get('legKey') : null);
            setHoverLeg(legKey);
            const rowsTarget = role === 'draft' || role === 'via' || role === 'parkingSuggest' ? null : feature;
            highlightRowsFor(rowsTarget, legKey);
            setInfoHover(role === 'draft' || role === 'via' || role === 'parkingSuggest' ? null : feature);
            const target = map.getTargetElement();
            if (target && !placeForm.isPicking()) {
                target.style.cursor = feature ? (isDraggable(feature) ? 'grab' : 'pointer')
                    : leg ? 'grab' : (stopPick ? 'crosshair' : '');
                const hint = leg ? t('Glisser pour faire passer ce trajet par un point') : '';
                if (target.title !== hint) target.title = hint;
            }
        });
        // Pointeur sorti de la carte : plus de trajet survolé (pendant un
        // glisser, le trajet saisi reste en évidence jusqu'au lâcher).
        map.getViewport().addEventListener('pointerleave', () => {
            if (dragging) return;
            setHoverLeg(null);
            highlightRowsFor(null);
        });
        bindPlanDrag(map);
        map.getViewport().addEventListener('contextmenu', (event) => onMapContextMenu(map, event));
        // Piles recalculées à chaque changement de zoom (éventail refermé).
        map.on('moveend', () => {
            if (map.getView().getResolution() === stackResolution) return;
            closeFan();
            updateStacks();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            closeFan();
            disarmMove();
            cancelStopPick();
            cancelLegDraw();
        });
    }

    function stackableFeatures(source) {
        return source.getFeatures()
            .filter((f) => f.get('role') === 'stop' && f.get('kind') !== KIND_PLACE && f.get('kind') !== KIND_BASE)
            .sort((a, b) => (a.get('index') ?? 0) - (b.get('index') ?? 0));
    }

    function updateStacks() {
        const map = deps.getMap();
        const source = parcoursLayer?.getSource();
        if (!map || !source) return;
        const resolution = map.getView().getResolution();
        stackResolution = resolution;
        const stops = stackableFeatures(source);
        for (const f of stops) f.setProperties({ stacked: false, stackKeys: null, stackLabel: null, stackEmphasis: null }, true);
        if (resolution) {
            const stacks = stackStops(stops.map((f) => deps.stackItem(f.getGeometry().getCoordinates(), f.get('key'), resolution)),
                paints.stopStyle().size * STACK_DISTANCE);
            for (const { rep, members } of stacks) {
                if (members.length < 2) continue;
                stops[rep].setProperties({
                    stackKeys: members.map((m) => stops[m].get('key')),
                    stackLabel: stackLabel(members.map((m) => stops[m].get('label') || '')),
                    // Mise en avant de la pile : catégories de ses étapes.
                    stackEmphasis: PARCOURS_EMPHASIS_KINDS.filter((kind) => members.some((m) => stopEmphasisKinds({
                        kind: stops[m].get('kind'), favorite: stops[m].get('favorite'),
                    }).includes(kind))),
                }, true);
                for (const m of members.slice(1)) stops[m].set('stacked', true, true);
            }
        }
        // Ligne survolée (ou qui a le focus) pendant que les piles changent :
        // l'étape a pu y entrer ou en sortir, sa mise en évidence la suit.
        if (hoveredStop) setHoveredStop(hoveredStop);
        parcoursLayer.changed();
    }

    function openFan(feature) {
        const map = deps.getMap();
        const source = parcoursLayer?.getSource();
        const keys = feature.get('stackKeys') || [];
        if (!map || !source || keys.length < 2) return;
        closeFan();
        deps.hidePopup();
        const center = feature.getGeometry().getCoordinates();
        const resolution = map.getView().getResolution();
        const offsets = fanOffsets(keys.length, paints.stopStyle().size);
        const byKey = new Map(stackableFeatures(source).map((f) => [f.get('key'), f]));
        const features = [new ol.Feature({ role: 'fancenter', geometry: new ol.geom.Point(center) })];
        keys.forEach((key, i) => {
            const stop = byKey.get(key);
            if (!stop) return;
            const position = [center[0] + offsets[i][0] * resolution, center[1] - offsets[i][1] * resolution];
            features.push(new ol.Feature({ role: 'fanline', geometry: new ol.geom.LineString([center, position]) }));
            features.push(new ol.Feature({
                role: 'fan',
                key,
                // Géocache ajoutée à la main : son lieu se déplace, pas un
                // ajustement de position.
                placeId: stop.get('placeId') ?? null,
                kind: stop.get('kind'),
                type: stop.get('type'),
                label: stop.get('label'),
                favorite: stop.get('favorite'),
                geometry: new ol.geom.Point(position),
            }));
        });
        fan = { repKey: feature.get('key'), keys };
        source.addFeatures(features);
        markArmed();
    }

    function closeFan() {
        if (!fan) return;
        fan = null;
        const source = parcoursLayer?.getSource();
        for (const f of source?.getFeatures() || []) {
            if (['fan', 'fanline', 'fancenter'].includes(f.get('role'))) source.removeFeature(f);
        }
        if (hoveredFeature && !source?.hasFeature(hoveredFeature)) hoveredFeature = null;
        parcoursLayer?.changed();
    }

    // Glisser un repère : la pose est enregistrée au lâcher (un lieu ou une
    // base), ou reportée dans le formulaire (point provisoire). Un appui
    // sans mouvement reste un clic (bulle).
    function bindPlanDrag(map) {
        const translate = new ol.interaction.Translate({
            layers: [parcoursLayer],
            filter: (feature) => isDraggable(feature) && !S().clock.running && !placeForm.isPicking(),
            hitTolerance: 5,
        });
        translate.on('translatestart', () => {
            dragging = true;
            deps.hidePopup();
            const target = map.getTargetElement();
            if (target) target.style.cursor = 'grabbing';
        });
        translate.on('translateend', (event) => {
            dragging = false;
            const target = map.getTargetElement();
            if (target) target.style.cursor = 'grab';
            const feature = event.features.item(0);
            const [sx, sy] = event.startCoordinate || [];
            const [ex, ey] = event.coordinate || [];
            if (!feature || (sx === ex && sy === ey)) return;
            const [lon, lat] = ol.proj.toLonLat(feature.getGeometry().getCoordinates());
            if (feature.get('role') === 'draft') {
                placeForm.setDraft({ lon, lat });
                return;
            }
            if (feature.get('role') === 'via') {
                const via = [...(deps.legViaOf?.(feature.get('from'), feature.get('to')) || [])];
                if (!via[feature.get('index')]) {
                    renderLayer();
                    return;
                }
                // Déplacé : sa liaison imposée le suit.
                via[feature.get('index')] = [lon, lat, ...via[feature.get('index')].slice(2)];
                saveVia(feature.get('from'), feature.get('to'), via);
                return;
            }
            // Un geste par « Déplacer » : le suivant redemande la bulle.
            disarmMove();
            if (feature.get('placeId') == null) {
                moveStopTo(feature.get('key'), lon, lat);
                return;
            }
            movePlaceTo(feature.get('placeId'), lon, lat);
        });
        map.addInteraction(translate);
        // Ajouté après Translate : consulté avant lui (et avant le
        // déplacement de la carte) ; ne prend que les appuis sur un tracé.
        bindLegDrag(map);
    }

    // --- Points de passage des trajets ----------------------------------------
    //
    // Glisser le tracé d'un trajet pose un point de passage là où on le
    // lâche (repère au calcul d'itinéraire, ou sommet de la ligne brisée d'un
    // trajet sans itinéraire) ; ses points se glissent (Translate) et se
    // retirent depuis leur bulle. Gardés sur l'ajustement du segment
    // (`leg:<départ>><arrivée>`, champ `via`). Pas sur un trajet porté par
    // une trace GPS : elle prime.
    let plannedStyleCache = null;
    function plannedStyle() {
        plannedStyleCache ??= new ol.style.Style({
            stroke: new ol.style.Stroke({ color: 'rgba(47, 158, 68, 0.75)', width: 2.5, lineDash: [5, 6] }),
        });
        return plannedStyleCache;
    }

    const VIA_COLOR = '#0072c6';
    const VIA_LINE_COLOR = '#f76707';
    let viaStyles = null;        // construits au premier dessin (ol chargé)

    function viaStyle(role) {
        viaStyles ??= {
            via: new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 6,
                    fill: new ol.style.Fill({ color: '#fff' }),
                    stroke: new ol.style.Stroke({ color: VIA_COLOR, width: 2.5 }),
                }),
            }),
            viaLine: new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 6,
                    fill: new ol.style.Fill({ color: '#fff' }),
                    stroke: new ol.style.Stroke({ color: VIA_LINE_COLOR, width: 2.5 }),
                }),
            }),
            viaGhost: new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 6,
                    fill: new ol.style.Fill({ color: 'rgba(0, 114, 198, 0.35)' }),
                    stroke: new ol.style.Stroke({ color: VIA_COLOR, width: 2.5 }),
                }),
            }),
            viaRubber: new ol.style.Style({
                stroke: new ol.style.Stroke({ color: VIA_COLOR, width: 2, lineDash: [6, 5] }),
            }),
        };
        return viaStyles[role] || null;
    }

    // --- Trajet mis en évidence -----------------------------------------------
    //
    // Le trajet qu'on modifie est repeint par-dessus son trait (liseré sombre
    // et jaune, couleur absente des palettes du trait) : celui ouvert dans la
    // liste des étapes, celui survolé ou saisi sur la carte, celui en cours
    // de dessin. Sur une ligne de journée (trait d'une seule couleur ou aux
    // couleurs des journées), seule sa portion `legs[i].start..end` est
    // repeinte. Montré même quand le trait du plan est masqué
    // (`plan_line: 'none'`) : on voit ce qu'on modifie.
    const LEG_FOCUS_COLOR = '#fab005';
    const LEG_FOCUS_CASING = 'rgba(33, 37, 41, 0.85)';
    let pickedLegKey = null;      // trajet ouvert dans la liste (« from>to »)
    let hoverLegKey = null;       // trajet survolé / saisi sur la carte
    const legFocusMemo = new WeakMap();  // feature `line` → Map(clé → [styles])

    function focusedLegKeys() {
        const keys = new Set();
        if (pickedLegKey) keys.add(pickedLegKey);
        if (hoverLegKey) keys.add(hoverLegKey);
        if (drawing) keys.add(`${drawing.from}>${drawing.to}`);
        return keys;
    }

    function legFocusStyles(feature) {
        const keys = focusedLegKeys();
        if (keys.size === 0) return null;
        const legs = (feature.get('legs') || []).filter((leg) => keys.has(leg.key));
        if (legs.length === 0) return null;
        const width = Math.max(3, paints.stopStyle().trail_width || 0);
        let memo = legFocusMemo.get(feature);
        if (!memo) {
            memo = new Map();
            legFocusMemo.set(feature, memo);
        }
        const styles = [];
        for (const leg of legs) {
            const memoKey = `${leg.key}|${width}`;
            let pair = memo.get(memoKey);
            if (!pair) {
                // Géométrie du plan figée : la feature est refaite à chaque
                // renderLayer, la portion se calcule une fois.
                const coords = feature.getGeometry().getCoordinates().slice(leg.start, leg.end + 1);
                if (coords.length < 2) continue;
                const geometry = new ol.geom.LineString(coords);
                pair = [
                    new ol.style.Style({
                        geometry,
                        stroke: new ol.style.Stroke({ color: LEG_FOCUS_CASING, width: width + 6, lineCap: 'round', lineJoin: 'round' }),
                    }),
                    new ol.style.Style({
                        geometry,
                        stroke: new ol.style.Stroke({ color: LEG_FOCUS_COLOR, width: width + 2, lineCap: 'round', lineJoin: 'round' }),
                    }),
                ];
                memo.set(memoKey, pair);
            }
            styles.push(...pair);
        }
        return styles.length ? styles : null;
    }

    function setPickedLeg(key) {
        const next = key || null;
        if (next === pickedLegKey) return;
        pickedLegKey = next;
        parcoursLayer?.changed();
    }

    function setHoverLeg(key) {
        const next = key || null;
        if (next === hoverLegKey) return;
        hoverLegKey = next;
        parcoursLayer?.changed();
    }

    // --- Raccourcir une trace GPS ----------------------------------------------
    //
    // Éditeur de coupe ouvert dans le panneau Traces GPS (setTrackTrim) : la
    // trace éditée est repassée en foncé, la partie choisie (intervalle de
    // temps, bornes interpolées comme au serveur) en jaune sous liseré
    // sombre, comme un trajet mis en évidence. Deux features à géométrie
    // multiligne, créées par renderLayer avant les points de passage et les
    // étapes (qui restent dessus) : un déplacement des curseurs ne fait que
    // changer leur géométrie. Un clic près de la trace (TRIM_PICK_PX) place
    // la borne la plus proche dans le temps (`onPick`) ; pendant l'édition,
    // les trajets ne se glissent pas (canEditLegs).
    const TRIM_PICK_PX = 12;
    let trim = null;              // { trackId, start, end, onPick }
    let trimFeatures = null;      // { trackId, track, full, sel }
    let trimStyles = null;

    function trimStyle(role) {
        trimStyles ??= {
            trimTrack: new ol.style.Style({
                stroke: new ol.style.Stroke({ color: 'rgba(33, 37, 41, 0.7)', width: 3, lineCap: 'round', lineJoin: 'round' }),
            }),
            trimSel: [
                new ol.style.Style({
                    stroke: new ol.style.Stroke({ color: LEG_FOCUS_CASING, width: 9, lineCap: 'round', lineJoin: 'round' }),
                }),
                new ol.style.Style({
                    stroke: new ol.style.Stroke({ color: LEG_FOCUS_COLOR, width: 5, lineCap: 'round', lineJoin: 'round' }),
                }),
            ],
        };
        return trimStyles[role];
    }

    const toMapLines = (segments) => segments.map((segment) => segment.map((p) => ol.proj.fromLonLat([p[0], p[1]])));

    function trimFeaturesFor(inputs) {
        trimFeatures = null;
        const track = trim && (inputs?.tracks || []).find((item) => item.id === trim.trackId);
        if (!track) return [];
        const full = new ol.Feature({ role: 'trimTrack', geometry: new ol.geom.MultiLineString(toMapLines(track.segments || [])) });
        const sel = new ol.Feature({ role: 'trimSel', geometry: new ol.geom.MultiLineString([]) });
        trimFeatures = { trackId: track.id, track, full, sel };
        updateTrimSelection();
        return [full, sel];
    }

    function updateTrimSelection() {
        if (!trim || !trimFeatures) return;
        trimFeatures.sel.getGeometry().setCoordinates(
            toMapLines(clipSegments(trimFeatures.track.segments, trim.start, trim.end)));
    }

    // `next` : { trackId, start, end, onPick } (secondes UTC) ou null.
    // `next` : { trackId, start, end, view, viewKey, onPick } (secondes UTC)
    // ou null — `view` : partie de la trace que l'éditeur travaille (une
    // journée du parcours), cadrée quand `viewKey` change.
    function setTrackTrim(next) {
        const before = trim;
        trim = next && Number.isFinite(next.start) && Number.isFinite(next.end) ? { ...next } : null;
        const track = trim && (S().inputs?.tracks || []).find((item) => item.id === trim.trackId);
        // Ouverture, fermeture, autre trace, ou trace relue (coupe) : le
        // plan est refait ; sinon seule la sélection bouge.
        if (!before !== !trim || (trim && (trimFeatures?.trackId !== trim.trackId || trimFeatures?.track !== track))) {
            if (parcoursLayer) renderLayer();
        } else {
            updateTrimSelection();
        }
        // Éditeur ouvert, ou autre journée : la carte cadre la partie de la
        // trace travaillée (une coupe ou un retour en arrière ne recadre pas).
        if (track && trim.viewKey !== before?.viewKey) {
            const part = trim.view ? clipSegments(track.segments, trim.view[0], trim.view[1]) : track.segments;
            const extent = [Infinity, Infinity, -Infinity, -Infinity];
            for (const segment of part || []) {
                for (const [lon, lat] of segment) {
                    extent[0] = Math.min(extent[0], lon);
                    extent[1] = Math.min(extent[1], lat);
                    extent[2] = Math.max(extent[2], lon);
                    extent[3] = Math.max(extent[3], lat);
                }
            }
            if (Number.isFinite(extent[0])) fitParcours(extent);
        }
    }

    // Clic près de la partie travaillée de la trace (pas d'une autre journée).
    function trimClickAt(map, pixel) {
        if (!trim || !trimFeatures) return false;
        const part = trim.view ? clipSegments(trimFeatures.track.segments, trim.view[0], trim.view[1])
            : trimFeatures.track.segments;
        const hit = nearestTime(part, pixel,
            (p) => map.getPixelFromCoordinate(ol.proj.fromLonLat([p[0], p[1]])) || [Infinity, Infinity]);
        if (!hit || hit.dist > TRIM_PICK_PX) return false;
        trim.onPick?.(Math.round(hit.t));
        return true;
    }

    function trimState() {
        if (!trim) return null;
        const sel = trimFeatures?.sel.getGeometry().getCoordinates() || [];
        return {
            trackId: trim.trackId,
            start: trim.start,
            end: trim.end,
            drawn: !!trimFeatures,
            pieces: sel.length,
            points: sel.reduce((n, line) => n + line.length, 0),
        };
    }

    function canEditLegs() {
        const { selectedId, ordered, clock } = S();
        return !!selectedId && !!ordered && !clock.running && !placeForm.isPicking() && !stopPick
            && !drawing && !trim && !deps.adjustmentsLocked();
    }

    // Trajet sous le pixel : le tracé touché, puis son segment le plus
    // proche du pointeur — { key, from, to, segment (dans le trajet),
    // coords (sommets du trajet, coordonnées carte) } ; null hors tracé, ou
    // sur un trajet porté par une trace GPS.
    function legAtPixel(map, pixel) {
        const feature = planFeatureAt(map, pixel, ['line']);
        // Trajet entre deux journées : ni points de passage ni dessin.
        if (!feature || feature.get('night')) return null;
        const coords = feature.getGeometry().getCoordinates();
        const at = map.getCoordinateFromPixel(pixel);
        if (!at || coords.length < 2) return null;
        let best = 0;
        let bestDist = Infinity;
        for (let i = 0; i < coords.length - 1; i++) {
            const dist = segmentDistance2(at, coords[i], coords[i + 1]);
            if (dist < bestDist) {
                bestDist = dist;
                best = i;
            }
        }
        const legs = feature.get('legs') || [];
        const leg = legs.find((l) => best >= l.start && best < l.end) || null;
        if (!leg || deps.trackPathOf?.(leg.key)) return null;
        return { ...leg, segment: best - leg.start, coords: coords.slice(leg.start, leg.end + 1) };
    }

    function segmentDistance2(p, a, b) {
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        const f = len2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
        const x = a[0] + f * dx - p[0];
        const y = a[1] + f * dy - p[1];
        return x * x + y * y;
    }

    // Rang du nouveau point dans les points de passage du trajet : après
    // ceux que le tracé atteint avant le segment saisi (leur sommet le plus
    // proche le long du tracé).
    function viaInsertIndex(hit, via) {
        const along = (point) => {
            const c = ol.proj.fromLonLat([point[0], point[1]]);
            let index = 0;
            let bestDist = Infinity;
            hit.coords.forEach((q, i) => {
                const dist = (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2;
                if (dist < bestDist) {
                    bestDist = dist;
                    index = i;
                }
            });
            return index;
        };
        return via.filter((point) => along(point) <= hit.segment).length;
    }

    function saveVia(fromKey, toKey, via) {
        if (!canEditLegs() || via.length > MAX_VIA_POINTS) {
            if (via.length > MAX_VIA_POINTS) {
                showToast(t('${n} points de passage au plus par trajet.', { n: MAX_VIA_POINTS }), 'warning');
            }
            renderLayer();
            return;
        }
        const round = (value) => Math.round(value * 1e6) / 1e6;
        // Liaison imposée d'un point (3e élément) : gardée telle quelle.
        deps.saveOverrides([{
            key: legOverrideKey(fromKey, toKey),
            via: via.length ? via.map(([lon, lat, link]) => (link ? [round(lon), round(lat), link] : [round(lon), round(lat)])) : null,
        }]);
    }

    function bindLegDrag(map) {
        let pending = null;      // { hit, via, index, startPixel, moved, ghost, rubber }
        const clearGhost = () => {
            const source = parcoursLayer?.getSource();
            for (const feature of [pending?.ghost, pending?.rubber]) {
                if (feature && source?.hasFeature(feature)) source.removeFeature(feature);
            }
        };
        map.addInteraction(new ol.interaction.Pointer({
            handleDownEvent: (event) => {
                if (!canEditLegs()) return false;
                // Un repère sous le pointeur garde la main (bulle, glisser).
                if (planFeatureAt(map, event.pixel, ['stop', 'fan', 'draft', 'via'])) return false;
                const hit = legAtPixel(map, event.pixel);
                if (!hit) return false;
                const via = deps.legViaOf?.(hit.from, hit.to) || [];
                pending = { hit, via, index: viaInsertIndex(hit, via), startPixel: event.pixel, moved: false };
                return true;
            },
            handleDragEvent: (event) => {
                if (!pending) return;
                if (!pending.moved) {
                    // Petit tremblement d'un clic : pas un glisser.
                    if (Math.hypot(event.pixel[0] - pending.startPixel[0], event.pixel[1] - pending.startPixel[1]) < 4) return;
                    pending.moved = true;
                    dragging = true;
                    deps.hidePopup();
                    const target = map.getTargetElement();
                    if (target) target.style.cursor = 'grabbing';
                    const from = deps.stopByKey(pending.hit.from);
                    const to = deps.stopByKey(pending.hit.to);
                    const controls = [[from.lon, from.lat], ...pending.via, [to.lon, to.lat]]
                        .map((p) => ol.proj.fromLonLat([p[0], p[1]]));
                    pending.before = controls[pending.index];
                    pending.after = controls[pending.index + 1];
                    pending.ghost = new ol.Feature({ role: 'viaGhost', geometry: new ol.geom.Point(event.coordinate) });
                    pending.rubber = new ol.Feature({
                        role: 'viaRubber',
                        geometry: new ol.geom.LineString([pending.before, event.coordinate, pending.after]),
                    });
                    parcoursLayer.getSource().addFeatures([pending.rubber, pending.ghost]);
                }
                pending.ghost.getGeometry().setCoordinates(event.coordinate);
                pending.rubber.getGeometry().setCoordinates([pending.before, event.coordinate, pending.after]);
            },
            handleUpEvent: (event) => {
                const done = pending;
                clearGhost();
                pending = null;
                if (done?.moved) {
                    dragging = false;
                    const target = map.getTargetElement();
                    if (target) target.style.cursor = '';
                    const [lon, lat] = ol.proj.toLonLat(event.coordinate);
                    const via = [...done.via];
                    via.splice(done.index, 0, [lon, lat]);
                    saveVia(done.hit.from, done.hit.to, via);
                }
                return false;
            },
        }));
    }

    function fillViaBubble(box, feature) {
        const wrap = document.createElement('div');
        wrap.className = 'parcours-bubble parcours-bubble-via';
        const title = document.createElement('div');
        title.className = 'fw-medium';
        title.textContent = t('Point de passage');
        // Liaison aux tronçons qui le touchent : ce que fait le plan, puis le
        // choix (automatique, par les chemins, en ligne droite).
        const link = feature.get('link');
        const state = document.createElement('div');
        state.className = 'small mb-1 parcours-via-state';
        state.textContent = link === 'line' ? t('Relié en ligne droite.')
            : link === 'route' ? t('Relié par les chemins du service, même loin de lui.')
                : feature.get('straight')
                    ? t('Le service ne connaît pas de chemin ici : relié en ligne droite.')
                    : t('Relié par les chemins du service.');
        const group = document.createElement('div');
        group.className = 'btn-group btn-group-sm mb-1 parcours-via-links';
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', t('Liaison du point de passage'));
        for (const [value, text] of [['auto', t('Automatique')], ['route', t('Chemins')], ['line', t('Ligne droite')]]) {
            const option = document.createElement('button');
            option.type = 'button';
            option.className = `btn ${link === value ? 'btn-primary' : 'btn-outline-secondary'} parcours-via-link`;
            option.dataset.link = value;
            option.setAttribute('aria-pressed', String(link === value));
            option.textContent = text;
            option.addEventListener('click', () => {
                deps.hidePopup();
                if (value === link) return;
                const via = [...(deps.legViaOf?.(feature.get('from'), feature.get('to')) || [])];
                const point = via[feature.get('index')];
                if (!point) return;
                via[feature.get('index')] = value === 'auto' ? [point[0], point[1]] : [point[0], point[1], value];
                saveVia(feature.get('from'), feature.get('to'), via);
            });
            group.append(option);
        }
        const hint = document.createElement('div');
        hint.className = 'small text-muted mb-1';
        hint.textContent = t('Glissez-le pour le déplacer.');
        const remove = deps.button('btn btn-sm btn-light parcours-via-remove', 'ti-trash', t('Retirer ce point de passage'),
            { text: t('Retirer') });
        remove.addEventListener('click', () => {
            deps.hidePopup();
            const via = [...(deps.legViaOf?.(feature.get('from'), feature.get('to')) || [])];
            via.splice(feature.get('index'), 1);
            saveVia(feature.get('from'), feature.get('to'), via);
        });
        wrap.append(title, state, group, hint, remove);
        box.append(wrap);
    }

    // --- Tracé à la main d'un trajet --------------------------------------------
    //
    // « Dessiner le trajet » (panneau du trajet dans la liste, ou clic droit
    // sur son tracé) : chaque clic sur la carte ajoute un point. Sans point
    // de passage existant, le tracé part du départ ; sinon il part du dernier
    // point existant et le prolonge — terminer (bouton, Entrée, double-clic
    // ou clic sur l'étape d'arrivée) AJOUTE les points tracés à la suite des
    // existants, dans la limite de MAX_VIA_POINTS. Les nouveaux points sont
    // en ligne droite, ou reliés par les chemins du service si « Suivre les
    // chemins » est coché (liaison automatique) ; les liaisons des points
    // existants ne changent pas. Retour arrière retire le dernier point du
    // tracé en cours (jamais un point existant), Échap ou « Annuler » renonce
    // sans rien changer. Barre d'outils flottante dans le viewport de la
    // carte (`.parcours-draw-bar`), tracé en cours sur une couche à part
    // (au-dessus du plan, jamais cliquable). Pour repartir de zéro, le
    // panneau du trajet propose déjà « Effacer les points de passage ».
    let drawing = null;          // { from, to, baseVia, points: [[lon, lat]], cursor, bar, keys }
    let drawSnap = false;        // « Suivre les chemins » : retenu d'un tracé à l'autre
    let drawLayer = null;
    let drawStyles = null;
    const DRAW_COLOR = '#f76707';

    function drawStyle(role) {
        drawStyles ??= {
            drawLine: new ol.style.Style({ stroke: new ol.style.Stroke({ color: DRAW_COLOR, width: 3 }) }),
            drawRest: new ol.style.Style({ stroke: new ol.style.Stroke({ color: DRAW_COLOR, width: 2, lineDash: [6, 6] }) }),
            drawPoint: new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 5,
                    fill: new ol.style.Fill({ color: '#fff' }),
                    stroke: new ol.style.Stroke({ color: DRAW_COLOR, width: 2.5 }),
                }),
            }),
        };
        return drawStyles[role] || null;
    }

    function ensureDrawLayer(map) {
        if (!drawLayer) {
            drawLayer = new ol.layer.Vector({
                source: new ol.source.Vector(),
                zIndex: LAYER_Z_INDEX + 1,
                style: (feature) => drawStyle(feature.get('role')),
            });
            drawLayer.set('name', 'parcours-draw');
        }
        if (!map.getLayers().getArray().includes(drawLayer)) map.addLayer(drawLayer);
        return drawLayer;
    }

    function drawEnds() {
        const from = drawing && deps.stopByKey(drawing.from);
        const to = drawing && deps.stopByKey(drawing.to);
        return from && to ? { a: [from.lon, from.lat], b: [to.lon, to.lat] } : null;
    }

    // Tracé en cours : départ → points existants → points ajoutés → pointeur
    // (trait plein), pointeur → arrivée (pointillé : ce qui reste à tracer).
    function renderDraw() {
        const map = deps.getMap();
        if (!map) return;
        const source = ensureDrawLayer(map).getSource();
        source.clear();
        const ends = drawEnds();
        if (!drawing || !ends) return;
        const project = (p) => ol.proj.fromLonLat([p[0], p[1]]);
        const done = [ends.a, ...drawing.baseVia, ...drawing.points];
        const head = drawing.cursor || done[done.length - 1];
        source.addFeatures([
            new ol.Feature({ role: 'drawLine', geometry: new ol.geom.LineString([...done, head].map(project)) }),
            new ol.Feature({ role: 'drawRest', geometry: new ol.geom.LineString([head, ends.b].map(project)) }),
            ...drawing.points.map((p) => new ol.Feature({ role: 'drawPoint', geometry: new ol.geom.Point(project(p)) })),
        ]);
        syncDrawBar();
    }

    function startLegDraw(fromKey, toKey) {
        if (!canEditLegs() || deps.trackPathOf?.(`${fromKey}>${toKey}`)) return false;
        const map = deps.getMap();
        if (!map || !deps.stopByKey(fromKey) || !deps.stopByKey(toKey)) return false;
        closeFan();
        disarmMove();
        deps.hidePopup();
        const baseVia = (deps.legViaOf?.(fromKey, toKey) || []).map((point) => point.slice(0, 3));
        if (baseVia.length >= MAX_VIA_POINTS) {
            // Le mode n'a plus rien à ajouter : le dire tout de suite plutôt
            // qu'à chaque clic. Le panneau du trajet permet déjà d'effacer
            // les points pour repartir de zéro.
            showToast(t('${n} points de passage au plus par trajet.', { n: MAX_VIA_POINTS }), 'warning');
            return false;
        }
        drawing = { from: fromKey, to: toKey, baseVia, points: [], cursor: null };
        // Le trajet redessiné est mis en évidence (legFocusStyles).
        parcoursLayer?.changed();
        // Double-clic : termine le tracé au lieu de zoomer.
        drawing.zoomers = map.getInteractions().getArray()
            .filter((i) => i instanceof ol.interaction.DoubleClickZoom && i.getActive());
        drawing.zoomers.forEach((i) => i.setActive(false));
        drawing.onMove = (event) => {
            if (event.dragging || !drawing) return;
            drawing.cursor = ol.proj.toLonLat(event.coordinate);
            renderDraw();
        };
        // Double-clic du navigateur (même endroit), pas celui d'OpenLayers :
        // il apparie deux clics rapides même éloignés, et un clic suivi d'un
        // double-clic ailleurs avalait ce dernier. Le second clic tombe sur
        // le point que le premier vient de poser, donc ignoré (`repeat`) :
        // cliquer vite le chemin ne coupe pas le tracé.
        drawing.onDblClick = (event) => {
            if (!drawing?.repeat) return;
            event.preventDefault();
            finishLegDraw();
        };
        drawing.onKey = (event) => {
            if (event.target?.closest?.('input, textarea, select, [contenteditable]')) return;
            if (event.key === 'Enter') {
                event.preventDefault();
                finishLegDraw();
            } else if (event.key === 'Backspace') {
                event.preventDefault();
                undoDrawPoint();
            }
        };
        map.on('pointermove', drawing.onMove);
        map.getViewport().addEventListener('dblclick', drawing.onDblClick);
        document.addEventListener('keydown', drawing.onKey);
        map.getTargetElement()?.classList.add('parcours-picking');
        drawing.bar = buildDrawBar(map);
        renderDraw();
        return true;
    }

    function buildDrawBar(map) {
        const bar = document.createElement('div');
        bar.className = 'parcours-draw-bar';
        bar.setAttribute('role', 'toolbar');
        bar.setAttribute('aria-label', t('Tracé à la main'));
        // Dans le viewport de la carte : ses clics ne doivent pas en être.
        for (const type of ['pointerdown', 'click', 'dblclick', 'contextmenu']) {
            bar.addEventListener(type, (event) => event.stopPropagation());
        }
        const text = document.createElement('div');
        text.className = 'small parcours-draw-text';
        const snapLabel = document.createElement('label');
        snapLabel.className = 'form-check form-check-inline small mb-0';
        const snap = document.createElement('input');
        snap.type = 'checkbox';
        snap.className = 'form-check-input parcours-draw-snap';
        snap.checked = drawSnap;
        snap.addEventListener('change', () => { drawSnap = snap.checked; });
        const snapText = document.createElement('span');
        snapText.className = 'form-check-label';
        snapText.textContent = t('Suivre les chemins entre les points');
        snapLabel.append(snap, snapText);
        const undo = deps.button('btn btn-sm btn-outline-secondary parcours-draw-undo', 'ti-arrow-back-up',
            t('Retirer le dernier point (Retour arrière)'));
        undo.addEventListener('click', undoDrawPoint);
        const finish = deps.button('btn btn-sm btn-primary parcours-draw-finish', 'ti-check',
            t('Terminer le tracé (Entrée)'), { text: t('Terminer') });
        finish.addEventListener('click', finishLegDraw);
        const cancel = deps.button('btn btn-sm btn-outline-secondary parcours-draw-cancel', 'ti-x',
            t('Annuler le tracé (Échap)'), { text: t('Annuler') });
        cancel.addEventListener('click', cancelLegDraw);
        const actions = document.createElement('div');
        actions.className = 'd-flex align-items-center gap-1 flex-wrap';
        actions.append(snapLabel, undo, finish, cancel);
        bar.append(text, actions);
        map.getViewport().append(bar);
        return bar;
    }

    function syncDrawBar() {
        if (!drawing?.bar) return;
        const from = deps.stopByKey(drawing.from);
        const to = deps.stopByKey(drawing.to);
        const n = drawing.points.length;
        const labels = { from: from ? stopLabel(from) : '', to: to ? stopLabel(to) : '' };
        const intro = drawing.baseVia.length
            ? t('Tracé à la main de ${from} à ${to} : cliquez la suite du chemin sur la carte.', labels)
            : t('Tracé à la main de ${from} à ${to} : cliquez le chemin sur la carte.', labels);
        const count = n === 1 ? t('1 point posé') : t('${n} points posés', { n });
        drawing.bar.querySelector('.parcours-draw-text').textContent = `${intro} ${count}`;
        const undo = drawing.bar.querySelector('.parcours-draw-undo');
        if (undo) undo.disabled = n === 0;
    }

    function undoDrawPoint() {
        if (!drawing?.points.length) return;
        drawing.points.pop();
        renderDraw();
    }

    // Clic pendant le tracé (moteur › popupAt) : un point de plus, ou la fin
    // sur l'étape d'arrivée. Le second clic d'un double-clic tombe au même
    // pixel que le point qu'il vient de poser : ignoré (le double-clic
    // termine).
    function drawClickAt(map, pixel) {
        const stop = planFeatureAt(map, pixel, ['stop']);
        if (stop && (stop.get('key') === drawing.to || stop.get('stackKeys')?.includes(drawing.to))) {
            finishLegDraw();
            return { handled: true };
        }
        const last = drawing.points[drawing.points.length - 1];
        const lastAt = last && map.getPixelFromCoordinate(ol.proj.fromLonLat([last[0], last[1]]));
        drawing.repeat = !!lastAt && Math.hypot(lastAt[0] - pixel[0], lastAt[1] - pixel[1]) < 6;
        if (drawing.repeat) return { handled: true };
        if (drawing.baseVia.length + drawing.points.length >= MAX_VIA_POINTS) {
            showToast(t('${n} points de passage au plus par trajet.', { n: MAX_VIA_POINTS }), 'warning');
            return { handled: true };
        }
        const coordinate = map.getCoordinateFromPixel(pixel);
        if (coordinate) drawing.points.push(ol.proj.toLonLat(coordinate));
        renderDraw();
        return { handled: true };
    }

    function endLegDraw() {
        const done = drawing;
        if (!done) return null;
        drawing = null;
        const map = deps.getMap();
        if (map) {
            map.un('pointermove', done.onMove);
            map.getViewport().removeEventListener('dblclick', done.onDblClick);
            map.getTargetElement()?.classList.remove('parcours-picking');
        }
        done.zoomers?.forEach((i) => i.setActive(true));
        document.removeEventListener('keydown', done.onKey);
        done.bar?.remove();
        drawLayer?.getSource().clear();
        parcoursLayer?.changed();
        return done;
    }

    function cancelLegDraw() {
        endLegDraw();
    }

    // Les points tracés prolongent ceux du trajet (aucun nouveau point : rien
    // ne change — « Effacer les points de passage » sert à repartir de zéro).
    function finishLegDraw() {
        const done = endLegDraw();
        if (!done || done.points.length === 0) return;
        const drawn = done.points.map(([lon, lat]) => (drawSnap ? [lon, lat] : [lon, lat, 'line']));
        const merged = appendDrawnVia(done.baseVia, drawn);
        if (!merged.added) return;
        if (merged.dropped) {
            showToast(t('${n} points de passage au plus par trajet.', { n: MAX_VIA_POINTS }), 'warning');
        }
        saveVia(done.from, done.to, merged.via);
    }

    // Relevé des tests : points de passage dessinés (pixel compris) et, pour
    // chaque trajet tracé, un pixel au milieu de son tracé (où le saisir).
    function viaState() {
        const map = deps.getMap();
        const features = parcoursLayer?.getSource().getFeatures() || [];
        const pixel = (c) => map?.getPixelFromCoordinate(c) || null;
        const legMid = {};
        for (const feature of features) {
            if (feature.get('role') !== 'line') continue;
            const coords = feature.getGeometry().getCoordinates();
            for (const leg of feature.get('legs') || []) {
                const a = coords[leg.start];
                const b = coords[leg.end];
                // Milieu du segment central du trajet : sur le tracé.
                const mid = Math.floor((leg.start + leg.end) / 2);
                const p = coords[mid];
                const q = coords[Math.min(mid + 1, leg.end)];
                legMid[leg.key] = a && b ? pixel([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]) : null;
            }
        }
        return {
            points: features.filter((f) => f.get('role') === 'via').map((f) => ({
                legKey: f.get('legKey'),
                index: f.get('index'),
                link: f.get('link'),
                straight: !!f.get('straight'),
                lonLat: ol.proj.toLonLat(f.getGeometry().getCoordinates()),
                pixel: pixel(f.getGeometry().getCoordinates()),
            })),
            legMid,
        };
    }

    // Étape glissée (lot 15) : sa position devient un ajustement, qui prime
    // sur toute autre et passe par l'historique comme les autres.
    // Ajustements verrouillés : le plan est redessiné, l'étape revient à sa
    // place.
    function moveStopTo(key, lon, lat) {
        const { selectedId, inputs } = S();
        closeFan();
        if (!selectedId || deps.adjustmentsLocked() || !inputs || !key) {
            renderLayer();
            return;
        }
        const round = (value) => Math.round(value * 1e6) / 1e6;
        deps.saveOverrides([{ key, position: { lat: round(lat), lon: round(lon) } }]);
    }

    // Refus (lecture en cours, erreur du serveur) : le repère revient à sa
    // place. Accepté : le déplacement entre dans l'historique (Ctrl+Z le
    // défait).
    async function movePlaceTo(id, lon, lat) {
        const place = deps.placeById(id);
        const before = place && { place: id, lat: place.lat, lon: place.lon };
        // record: false — l'entrée `{ place, lat, lon }` est posée ici même.
        if (!(await deps.updatePlace(id, { lat, lon }, { record: false }))) renderLayer();
        else if (before) deps.pushHistory(before);
    }

    // Bulle d'une étape du plan (moteur › popupAt, appelé par le clic de
    // mapgl.js) : rien pendant une pose, une lecture ou juste après un
    // glisser.
    function parcoursPopupAt(pixel) {
        const { clock } = S();
        if (drawing) {
            // Une lecture lancée pendant le tracé y met fin.
            if (clock.running) cancelLegDraw();
            else {
                const map = deps.getMap();
                return map ? drawClickAt(map, pixel) : null;
            }
        }
        if (placeForm.isPicking() || clock.running || placeForm.isClickMuted()) return null;
        const map = deps.getMap();
        if (!map || !parcoursLayer?.getVisible()) return null;
        // Un clic (ailleurs ou sur le repère, sans le glisser) renonce au
        // déplacement armé.
        disarmMove();
        if (stopPick) return pickStopAt(map, pixel);
        // Coupe d'une trace : un clic près d'elle place une borne.
        if (trimClickAt(map, pixel)) return { handled: true };
        const feature = planFeatureAt(map, pixel, ['stop', 'fan', 'via', 'parkingSuggest']);
        // Clic hors de l'éventail ouvert : il se referme.
        if (fan && feature?.get('role') !== 'fan') closeFan();
        if (feature?.get('role') === 'parkingSuggest') {
            return { coordinate: feature.getGeometry().getCoordinates(), render: (box) => fillParkingBubble(box, feature) };
        }
        if (feature?.get('role') === 'via') {
            return { coordinate: feature.getGeometry().getCoordinates(), render: (box) => fillViaBubble(box, feature) };
        }
        // Une pile s'écarte en éventail, sans bulle.
        if (feature?.get('role') === 'stop' && (feature.get('stackKeys')?.length || 0) > 1) {
            openFan(feature);
            return { handled: true };
        }
        const stop = feature ? deps.stopByKey(feature.get('key')) : null;
        if (!stop) return null;
        // Le panneau d'ajustement d'une autre étape, resté ouvert, se ferme :
        // la liste montre l'étape cliquée.
        deps.closeDetailsExcept?.(stop.key);
        // Sa ligne mise en avant dans la liste, tant que la bulle la montre.
        deps.pickStopRow?.(stop);
        return { coordinate: feature.getGeometry().getCoordinates(), render: (box) => fillStopBubble(box, stop) };
    }

    // --- Photo choisie dans l'onglet Photos ----------------------------------
    //
    // Couche à part (sous le plan, jamais cliquable) : anneau orange autour de
    // l'étape de la photo ouverte, repère à l'endroit de la prise de vue
    // (EXIF ou trace) et trait pointillé entre les deux — distincts du halo
    // bleu de la sélection de la liste. Une nouvelle photo hors de la vue
    // l'y ramène (sans zoomer davantage).
    //
    // « Choisir l'étape sur la carte » : le clic suivant sur une étape la
    // donne à `onPick` (une pile s'ouvre d'abord en éventail) ; Échap, ou un
    // clic hors des étapes, renonce. `onEnd` suit la fin dans tous les cas.
    let focusLayer = null;
    let photoFocus = null;        // { id, stopKey, lon, lat }
    let stopPick = null;          // { onPick, onEnd, toast }

    const FOCUS_COLOR = 'rgba(247, 103, 7, 0.95)';
    let focusStyles = null;       // construits au premier dessin (ol chargé)

    function focusStyle(role) {
        focusStyles ??= {
            ring: new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 17,
                    fill: new ol.style.Fill({ color: 'rgba(247, 103, 7, 0.12)' }),
                    stroke: new ol.style.Stroke({ color: FOCUS_COLOR, width: 3 }),
                }),
            }),
            link: new ol.style.Style({ stroke: new ol.style.Stroke({ color: FOCUS_COLOR, width: 2, lineDash: [6, 5] }) }),
            photo: new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 7,
                    fill: new ol.style.Fill({ color: '#fff' }),
                    stroke: new ol.style.Stroke({ color: FOCUS_COLOR, width: 3 }),
                }),
            }),
        };
        return focusStyles[role] || null;
    }

    function ensureFocusLayer() {
        const map = deps.getMap();
        if (!map) return null;
        if (!focusLayer) {
            focusLayer = new ol.layer.Vector({
                source: new ol.source.Vector(),
                // Sous le plan : l'anneau fait halo autour de la pastille, dont
                // le numéro reste lisible ; le repère d'une photo prise sur
                // l'étape même passe dessous.
                zIndex: LAYER_Z_INDEX - 1,
                style: (feature) => focusStyle(feature.get('role')),
            });
            focusLayer.set('name', 'parcours-photo-focus');
            focusLayer.setVisible(parcoursLayer?.getVisible() ?? true);
        }
        if (!map.getLayers().getArray().includes(focusLayer)) map.addLayer(focusLayer);
        return focusLayer;
    }

    // Redessinée avec le plan : l'étape a pu bouger (reconstruction).
    function drawPhotoFocus() {
        const layer = photoFocus ? ensureFocusLayer() : focusLayer;
        if (!layer) return;
        const source = layer.getSource();
        source.clear();
        if (!photoFocus) return;
        const stop = photoFocus.stopKey ? deps.stopByKey(photoFocus.stopKey) : null;
        const stopAt = stop ? ol.proj.fromLonLat([stop.lon, stop.lat]) : null;
        const at = Number.isFinite(photoFocus.lon) && Number.isFinite(photoFocus.lat)
            ? ol.proj.fromLonLat([photoFocus.lon, photoFocus.lat]) : null;
        const features = [];
        if (at && stopAt) features.push(new ol.Feature({ role: 'link', geometry: new ol.geom.LineString([at, stopAt]) }));
        if (stopAt) features.push(new ol.Feature({ role: 'ring', geometry: new ol.geom.Point(stopAt) }));
        if (at) features.push(new ol.Feature({ role: 'photo', geometry: new ol.geom.Point(at) }));
        source.addFeatures(features);
    }

    function setPhotoFocus(focus) {
        const before = photoFocus?.id ?? null;
        photoFocus = focus ? { ...focus } : null;
        drawPhotoFocus();
        if (photoFocus && photoFocus.id !== before) bringFocusIntoView();
    }

    // Anneau ou repère hors de la vue (marge de 40 px) : la vue se recentre
    // dessus, et ne dézoome que s'il le faut pour tout montrer.
    function bringFocusIntoView() {
        const map = deps.getMap();
        const size = map?.getSize();
        const extent = focusLayer?.getSource().getExtent();
        if (!map || !size || !extent || ol.extent.isEmpty(extent) || S().clock.running) return;
        const view = map.getView();
        const inner = ol.extent.buffer(view.calculateExtent(size), -40 * view.getResolution());
        if (ol.extent.containsExtent(inner, extent)) return;
        view.fit(ol.extent.buffer(extent, 1), { padding: [80, 80, 80, 80], maxZoom: view.getZoom(), duration: 300, size });
    }

    function pickStop({ onPick, onEnd = null, message }) {
        cancelStopPick();
        stopPick = { onPick, onEnd, toast: showToast(message, 'info', '', 0) };
    }

    function cancelStopPick() {
        if (!stopPick) return;
        const { toast, onEnd } = stopPick;
        stopPick = null;
        if (toast) hideToast(toast);
        const target = deps.getMap()?.getTargetElement();
        if (target?.style.cursor === 'crosshair') target.style.cursor = '';
        onEnd?.();
    }

    function pickStopAt(map, pixel) {
        const feature = planFeatureAt(map, pixel, ['stop', 'fan']);
        if (fan && feature?.get('role') !== 'fan') closeFan();
        if (feature?.get('role') === 'stop' && (feature.get('stackKeys')?.length || 0) > 1) {
            openFan(feature);
            return { handled: true };
        }
        const stop = feature ? deps.stopByKey(feature.get('key')) : null;
        if (!stop) {
            cancelStopPick();
            return { handled: true };
        }
        if (isDerivedStop(stop)) {
            showToast(t('Une base ne reçoit pas de photo : choisissez une étape.'), 'warning');
            return { handled: true };
        }
        const { onPick } = stopPick;
        cancelStopPick();
        closeFan();
        onPick(stop);
        return { handled: true };
    }

    // Bulle d'un parking proposé sur la carte : qui l'indique, par journée,
    // puis création directe du lieu pour la journée choisie.
    function fillParkingBubble(box, feature) {
        const wrap = document.createElement('div');
        wrap.className = 'parcours-bubble parcours-bubble-parking';
        const title = document.createElement('div');
        title.className = 'gc-popup-title';
        title.textContent = feature.get('name') || t('Parking');
        wrap.append(title);
        const days = feature.get('days') || [];
        const shortDay = (date) => formatDay(date, { weekday: 'short', day: 'numeric', month: 'short' });
        const cachesOf = (date, codes) => {
            const day = S().ordered?.days?.find((d) => d.date === date);
            return (codes || []).map((code) => {
                const stop = day?.stops.find((item) => item.code === code);
                return stop ? stopLabel(stop) : code;
            }).join(', ');
        };
        for (const day of days) {
            const note = document.createElement('div');
            note.className = 'gc-popup-note';
            const indicated = t('Indiqué par ${caches}', { caches: cachesOf(day.date, day.codes) });
            note.textContent = days.length > 1 ? `${shortDay(day.date)} · ${indicated}` : indicated;
            wrap.append(note);
        }
        const actions = document.createElement('div');
        actions.className = 'parcours-bubble-row';
        for (const day of days) {
            const text = days.length === 1 ? t('Utiliser ce parking')
                : t('Utiliser pour le ${day}', { day: shortDay(day.date) });
            const use = deps.button('btn btn-sm btn-light parcours-parking-use', 'ti-parking', text, { text });
            use.disabled = deps.adjustmentsLocked();
            use.addEventListener('click', () => {
                deps.hidePopup();
                deps.createPlace({
                    kind: KIND_PLACE,
                    name: (feature.get('name') || t('Parking')).slice(0, 80),
                    lat: feature.get('lat'),
                    lon: feature.get('lon'),
                    date: day.date,
                    time: null,
                    category: 'parking',
                });
            });
            actions.append(use);
        }
        wrap.append(actions);
        box.append(wrap);
    }

    // Bulle : nom, heure et raison de la place, puis les gestes courants —
    // épingler l'heure, exclure l'étape (supprimer un lieu), ouvrir le
    // panneau complet. Chaque geste ferme la bulle.
    function fillStopBubble(box, stop) {
        const { photoByStop } = S();
        const wrap = document.createElement('div');
        wrap.className = 'parcours-bubble';
        wrap.dataset.stopKey = stop.key;
        const title = document.createElement('div');
        title.className = 'gc-popup-title';
        const number = paints.currentStopLabels().get(stop.key);
        title.textContent = number ? `${number} · ${stopLabel(stop)}` : stopLabel(stop);
        const detail = document.createElement('div');
        detail.className = 'gc-popup-note';
        fillStopDetail(detail, stop, {
            time: stopTime(stop),
            photoCount: photoByStop.get(stop.key)?.length || 0,
            linkClass: 'gc-popup-link parcours-bubble-gc',
        });
        wrap.append(title, detail);
        const facts = stopFacts(stop);
        if (facts) {
            const line = document.createElement('div');
            line.className = 'gc-popup-note parcours-bubble-facts';
            line.textContent = facts;
            wrap.append(line);
        }
        // Ses photos : un clic ouvre la photo dans l'onglet Photos.
        const photos = deps.photoStrip?.(stop.key, { max: 4 });
        if (photos) wrap.append(photos);
        const done = (action) => () => {
            deps.hidePopup();
            action();
        };
        const place = deps.placeOf(stop);

        if (!isDerivedStop(stop)) {
            const row = document.createElement('div');
            row.className = 'parcours-bubble-row';
            const input = document.createElement('input');
            input.type = 'time';
            input.className = 'form-control form-control-sm parcours-bubble-time';
            input.setAttribute('aria-label', t('Heure'));
            const pinned = deps.pinnedTimeOf(stop);
            input.value = pinned || minutesToTime(stop.arrivalMin);
            const pin = deps.button('btn btn-sm btn-light parcours-bubble-pin', 'ti-pin', t('Épingler cette heure'),
                { text: t('Épingler') });
            pin.addEventListener('click', done(() => deps.pinStopTime(stop, input.value)));
            input.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') pin.click();
            });
            row.append(input, pin);
            if (pinned) {
                const unpin = deps.button('btn btn-sm btn-outline-light parcours-bubble-unpin', 'ti-pinned-off',
                    t('Retirer l’heure épinglée'));
                unpin.addEventListener('click', done(() => deps.pinStopTime(stop, null)));
                row.append(unpin);
            }
            wrap.append(row);
        }

        // Fiche de l'étape : normale (suit les réglages de l'onglet Style),
        // prioritaire en permanent (même filtrée, posée avant les autres)
        // ou jamais. L'aide rappelle la portée réelle de la priorité :
        // « toujours » serait faux en temporaire ou fiche coupée.
        const cardRow = document.createElement('div');
        cardRow.className = 'parcours-bubble-row';
        const cardLabel = document.createElement('span');
        cardLabel.className = 'gc-popup-note';
        cardLabel.textContent = t('Fiche');
        const cardSelect = document.createElement('select');
        cardSelect.className = 'form-select form-select-sm parcours-bubble-card';
        cardSelect.setAttribute('aria-label', t('Fiche de l’étape'));
        for (const [value, label] of [['', t('Normale')], ['force', t('Prioritaire en permanent')], ['hide', t('Jamais')]]) {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = label;
            cardSelect.append(option);
        }
        cardSelect.value = stop.infoCard === 'force' || stop.infoCard === 'hide' ? stop.infoCard : '';
        cardSelect.addEventListener('change', done(() => deps.saveOverrides([{ key: stop.key, infoCard: cardSelect.value || null }])));
        cardRow.append(cardLabel, cardSelect);
        wrap.append(cardRow);
        const cardHint = document.createElement('div');
        cardHint.id = 'parcoursBubbleCardHint';
        cardHint.className = 'gc-popup-note parcours-bubble-card-hint';
        cardHint.textContent = t('« Prioritaire en permanent » passe le filtre et donne la priorité de placement à cette fiche ; sans effet hors du mode permanent.');
        cardSelect.setAttribute('aria-describedby', cardHint.id);
        wrap.append(cardHint);

        const actions = document.createElement('div');
        actions.className = 'parcours-bubble-row';
        // Cache sans parking déclaré : « Parking » en pose un à côté, en
        // boucle avec elle (aller avant, retour après), prêt à être glissé.
        if (isCountedStop(stop) && !isDerivedStop(stop) && !cacheParkingOf(stop)) {
            const parking = deps.button('btn btn-sm btn-outline-light parcours-bubble-cache-parking', 'ti-parking',
                t('Ajouter un parking pour cette cache'), { text: t('Parking') });
            parking.disabled = deps.adjustmentsLocked();
            parking.addEventListener('click', done(() => { void addParkingForCache(stop); }));
            actions.append(parking);
        }
        if (place || isCountedStop(stop)) {
            const move = deps.button('btn btn-sm btn-outline-light parcours-bubble-move', 'ti-arrows-move',
                place ? t('Déplacer le repère sur la carte') : t('Corriger la position de l’étape sur la carte'),
                { text: t('Déplacer') });
            move.addEventListener('click', done(() => {
                // Le glisser du repère est un geste de la carte 2D : en vue
                // 3D, la bascule est rendue d'abord (sans effet en 2D).
                deps.exit3d?.();
                armMove(stop, place);
            }));
            actions.append(move);
        }
        if (isCountedStop(stop) && !place) {
            const exclude = deps.button('btn btn-sm btn-outline-light parcours-bubble-exclude', 'ti-eye-off',
                t('Exclure du parcours'), { text: t('Exclure') });
            exclude.addEventListener('click', done(() => deps.excludeStop(stop)));
            actions.append(exclude);
            if (stop.positionMoved) {
                const reset = deps.button('btn btn-sm btn-outline-light parcours-bubble-position', 'ti-map-pin-off',
                    t('Revenir à la position de la cache'), { text: t('Position d’origine') });
                reset.addEventListener('click', done(() => deps.saveOverrides([{ key: stop.key, position: null }])));
                actions.append(reset);
            }
        } else if (place) {
            const label = place.kind === KIND_BASE ? t('Supprimer la base')
                : place.kind === KIND_CACHE ? t('Supprimer la géocache') : t('Supprimer le lieu');
            const question = place.kind === KIND_BASE ? t('Supprimer cette base du parcours ?')
                : place.kind === KIND_CACHE ? t('Retirer du parcours cette géocache ajoutée à la main ?')
                    : t('Supprimer ce lieu du parcours ?');
            const remove = deps.button('btn btn-sm btn-outline-light parcours-bubble-delete', 'ti-trash', label,
                { text: t('Supprimer') });
            remove.addEventListener('click', done(() => {
                showConfirmation(
                    question,
                    label,
                    () => deps.deletePlace(place.id),
                    null,
                    { danger: true, confirmText: t('Supprimer') },
                );
            }));
            actions.append(remove);
        }
        const more = deps.button('btn btn-sm btn-outline-light parcours-bubble-details', 'ti-adjustments',
            t('Tous les réglages de l’étape'), { text: t('Détails') });
        more.addEventListener('click', done(() => deps.openStopDetails(stop.key)));
        actions.append(more);
        wrap.append(actions);
        box.append(wrap);
    }

    // --- Parking d'une cache, depuis sa bulle ---------------------------------
    //
    // Raccourci du panneau des boucles (parcours_loop_panel.mjs) pour une
    // seule cache : le lieu parking est créé avec la boucle `{ keys: [cache],
    // back: true, mode }` — la reconstruction le place juste avant la cache et
    // ferme la boucle par le retour juste après. Place : le parking indiqué
    // par la fiche de la cache s'il n'est pas encore posé (nom compris),
    // sinon à côté de la cache. Le repère est ensuite armé comme par
    // « Déplacer » : il n'y a plus qu'à le glisser. Un seul Annuler défait le
    // glisser, le suivant la création.

    function dayOfStop(stop) {
        return S().ordered?.days?.find((day) => day.stops.some((item) => item.key === stop.key)) || null;
    }

    // Parking posé dont la boucle déclarée compte déjà cette cache.
    function cacheParkingOf(stop) {
        return (S().inputs?.places || []).find((place) => place.kind === KIND_PLACE
            && place.category === PARKING_CATEGORY
            && Array.isArray(place.loop?.keys) && place.loop.keys.includes(stop.key)) || null;
    }

    // Point à côté de la cache, au nord-ouest : PARKING_OFFSET_PX au zoom
    // courant, borné au sol. `zoomTo` : résolution qui montre l'écart borné
    // à PARKING_OFFSET_PX quand la vue est trop éloignée (null sinon).
    function parkingSpotBeside(stop) {
        const resolution = deps.getMap()?.getView().getResolution();
        // Mètres projetés (Web Mercator) par mètre au sol à cette latitude.
        const scale = 1 / Math.cos((stop.lat * Math.PI) / 180);
        const wanted = Number.isFinite(resolution) ? (PARKING_OFFSET_PX * resolution) / scale : PARKING_OFFSET_MAX_M;
        const meters = Math.min(PARKING_OFFSET_MAX_M, Math.max(PARKING_OFFSET_MIN_M, wanted));
        const step = meters * scale * Math.SQRT1_2;
        const [x, y] = ol.proj.fromLonLat([stop.lon, stop.lat]);
        const [lon, lat] = ol.proj.toLonLat([x - step, y + step]);
        return { lon, lat, zoomTo: wanted > PARKING_OFFSET_MAX_M ? (meters * scale) / PARKING_OFFSET_PX : null };
    }

    // Vue amenée sur la cache et son parking : zoom si l'écart y serait
    // invisible, recentrage si le parking tombe hors de la vue.
    function showCacheParking(stop, spot, zoomTo) {
        const map = deps.getMap();
        const size = map?.getSize();
        if (!map || !size) return;
        const view = map.getView();
        const from = ol.proj.fromLonLat([stop.lon, stop.lat]);
        const to = ol.proj.fromLonLat([spot.lon, spot.lat]);
        const center = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
        if (zoomTo && zoomTo < view.getResolution()) {
            view.animate({ center, resolution: zoomTo, duration: 300 });
            return;
        }
        const inner = ol.extent.buffer(view.calculateExtent(size), -40 * view.getResolution());
        if (!ol.extent.containsCoordinate(inner, to)) view.animate({ center, duration: 300 });
    }

    async function addParkingForCache(stop) {
        const { inputs, ordered } = S();
        const day = dayOfStop(stop);
        if (!inputs || !day || deps.adjustmentsLocked() || cacheParkingOf(stop)) return;
        // Le glisser est un geste de la carte 2D (comme « Déplacer »).
        deps.exit3d?.();
        const places = (inputs.places || []).filter((place) => place.date == null || place.date === day.date);
        const indicated = stop.code
            ? suggestParkingsForStops([stop.code], inputs.parkings, places, { near: [stop.lon, stop.lat] })[0] || null
            : null;
        const beside = indicated ? null : parkingSpotBeside(stop);
        const spot = indicated || beside;
        const round = (value) => Math.round(value * 1e6) / 1e6;
        showCacheParking(stop, spot, beside?.zoomTo ?? null);
        const place = await deps.createPlace({
            kind: KIND_PLACE,
            category: PARKING_CATEGORY,
            name: (indicated?.name || t('Parking')).slice(0, 80),
            lat: round(spot.lat),
            lon: round(spot.lon),
            date: day.date,
            time: null,
            loop: {
                keys: [stop.key],
                back: true,
                mode: ordered?.softMode || inputs.parcours?.soft_mode || 'walk',
            },
        });
        if (!place?.id) return;
        // Créé et dessiné (la relecture reconstruit le plan) : prêt à glisser.
        armMove({ key: `place:${place.id}`, placeId: place.id }, place);
    }

    // Clic droit au repos : la bulle de l'étape visée, sinon un menu pour
    // poser un lieu, une base ou une géocache oubliée à cet endroit
    // (formulaire de l'onglet Données, type choisi d'avance). Sans parcours ouvert, le menu du
    // navigateur.
    function onMapContextMenu(map, event) {
        const { ordered, selectedId, clock } = S();
        if (!ordered || !selectedId) return;
        event.preventDefault();
        if (placeForm.isPicking() || clock.running || drawing) return;
        const pixel = map.getEventPixel(event);
        // Sur le tracé d'un trajet (hors repère) : « Dessiner ce trajet à la
        // main », avant les poses de lieux.
        const leg = !planFeatureAt(map, pixel, ['stop', 'fan', 'via', 'parkingSuggest']) && canEditLegs() ? legAtPixel(map, pixel) : null;
        const own = leg ? null : parcoursPopupAt(pixel);
        if (own) {
            if (own.coordinate) deps.showPopup(own.coordinate, own.render);
            return;
        }
        const coordinate = map.getCoordinateFromPixel(pixel);
        if (!coordinate) return;
        // En 3D, la coordonnée OpenLayers ne sert qu'à ancrer la bulle sous
        // le pointeur : le point visé se lit sur la carte 3D (relief compris).
        const at = deps.lonLatAt ? deps.lonLatAt(pixel) : ol.proj.toLonLat(coordinate);
        if (!at) return;
        const [lon, lat] = at;
        deps.showPopup(coordinate, (box) => {
            const wrap = document.createElement('div');
            wrap.className = 'parcours-bubble parcours-bubble-menu';
            if (leg) {
                const text = t('Dessiner ce trajet à la main');
                const item = deps.button('btn btn-sm btn-light parcours-bubble-draw', 'ti-pencil', text, { text });
                item.addEventListener('click', () => {
                    deps.hidePopup();
                    startLegDraw(leg.from, leg.to);
                });
                wrap.append(item);
            }
            for (const [suffix, kind, icon, text, extra] of [
                ['parking', KIND_PLACE, 'ti-parking', t('Poser un parking ici'), { category: 'parking' }],
                ['place', KIND_PLACE, 'ti-map-pin-plus', t('Poser un lieu ici'), {}],
                ['base', KIND_BASE, 'ti-home-plus', t('Poser une base ici'), {}],
                ['cache', KIND_CACHE, 'ti-plus', t('Ajouter une géocache ici'), {}],
            ]) {
                const item = deps.button(`btn btn-sm btn-light parcours-bubble-add-${suffix}`, icon, text, { text });
                item.addEventListener('click', () => {
                    deps.hidePopup();
                    placeForm.cancel();
                    deps.showDataTab();
                    placeForm.openForm({ lon, lat }, { kind, ...extra });
                    el('parcoursPlaceForm')?.scrollIntoView({ block: 'nearest' });
                });
                wrap.append(item);
            }
            box.append(wrap);
        });
    }

    // Feature du plan correspondant à une étape : la clé pour un point
    // donné, le lieu pour une base dessinée une seule fois quelles que
    // soient ses occurrences dans les journées.
    // Étape d'une pile : la pile (ou, éventail ouvert, sa place dans
    // l'éventail).
    function stopFeatureFor(stop) {
        const source = parcoursLayer?.getSource();
        if (!source || !stop) return null;
        const features = source.getFeatures();
        const fanned = features.find((f) => f.get('role') === 'fan' && f.get('key') === stop.key);
        if (fanned) return fanned;
        const feature = features.find((f) => f.get('role') === 'stop'
            && (f.get('key') === stop.key || (stop.placeId != null && f.get('placeId') === stop.placeId))) || null;
        if (!feature?.get('stacked')) return feature;
        return features.find((f) => f.get('role') === 'stop' && f.get('stackKeys')?.includes(stop.key)) || feature;
    }

    // Sélection multiple de la liste : le style lit l'ensemble à chaque
    // dessin (parcours_paints.mjs › haloOf) — une pile porte le halo dès
    // qu'un de ses membres est sélectionné.
    function isSelectedFeature(feature) {
        if (!selectedKeys.size) return false;
        const role = feature.get('role');
        if (role !== 'stop' && role !== 'fan') return false;
        if (selectedKeys.has(feature.get('key'))) return true;
        return role === 'stop' && !!feature.get('stackKeys')?.some((key) => selectedKeys.has(key));
    }

    function setSelectedKeys(keys) {
        selectedKeys = keys instanceof Set ? keys : new Set(keys || []);
        parcoursLayer?.changed();
    }

    function setHoveredStop(stop) {
        hoveredStop = stop || null;
        const feature = stopFeatureFor(stop);
        if (feature === hoveredFeature) return;
        hoveredFeature?.set('hovered', false);
        hoveredFeature = feature;
        hoveredFeature?.set('hovered', true);
        // La fiche suit l'étape de la ligne survolée (pas la pile qui la
        // porte : celle de l'étape elle-même).
        setInfoHover(stop ? { key: stop.key, feature } : null);
    }

    // --- Fiche des caches au repos (points.parcours_info) ---------------------
    //
    // Permanent (« toutes les étapes ») : une fiche par étape comptée seule à
    // sa place (une pile n'en a pas ; ouverte en éventail, chacune la sienne).
    // Temporaire (« étape en cours ») : celle de l'étape survolée, sur la
    // carte ou dans la liste. Dessinée par la lecture (`drawInfoLabels`),
    // au-dessus du plan.
    //
    // Sous-onglet Style › Fiches ouvert : le réglage se juge tout de suite —
    // une vraie fiche est épinglée sur l'étape la plus proche du centre de
    // la vue (`preview` du relevé), même si la fiche est coupée, et le
    // survol d'une autre étape montre la sienne. Un cartouche réglé montre
    // cette même étape à sa place sur l'image (`fixed` du relevé), y compris
    // en permanent dont toutes les fiches sont déjà visibles à côté des
    // étapes. L'étape épinglée est gardée tant qu'elle est visible, pour ne
    // pas sauter d'une étape à l'autre au fil du panoramique.
    let infoHover = null;          // { key, feature } de l'étape survolée
    let infoPreview = null;        // { key, feature } de l'étape épinglée
    let restInfo = { near: [], hidden: 0, preview: null, fixed: null };

    // Le sous-onglet Fiches est-il ouvert — et visible : un volet d'onglet
    // masqué (onglet principal quitté) n'a pas de boîte de mise en page.
    function studioOpen() {
        const pane = el('tabParcoursInfo');
        return !!pane && pane.classList.contains('active') && pane.offsetParent !== null;
    }

    function infoEntryOf(feature, force = false, preview = false) {
        const stop = deps.stopByKey(feature.get('key'));
        return stop ? { stop, coords: feature.getGeometry().getCoordinates(), alpha: 1, force, preview } : null;
    }

    function infoFeatureEligible(feature, places = false) {
        const role = feature.get('role');
        const kind = feature.get('kind');
        if ((kind === KIND_PLACE || kind === KIND_BASE) && !places) return false;
        return role === 'fan' || (role === 'stop' && !feature.get('stacked') && !feature.get('stackKeys'));
    }

    // Fiche épinglée du studio : l'étape la plus proche du centre de la
    // vue, gardée tant qu'elle reste valide et visible.
    function previewInfoEntry(places = false) {
        const source = parcoursLayer?.getSource();
        const map = deps.getMap();
        const center = map?.getView()?.getCenter();
        if (!source || !center) return null;
        if (infoPreview?.feature && source.hasFeature(infoPreview.feature) && infoFeatureEligible(infoPreview.feature, places)) {
            const px = map.getPixelFromCoordinate(infoPreview.feature.getGeometry().getCoordinates());
            const size = map.getSize() || [0, 0];
            if (px[0] >= 0 && px[1] >= 0 && px[0] <= size[0] && px[1] <= size[1]) {
                return infoEntryOf(infoPreview.feature, true, true);
            }
        }
        let best = null;
        let bestDist = Infinity;
        for (const feature of source.getFeatures()) {
            if (!infoFeatureEligible(feature, places)) continue;
            const [x, y] = feature.getGeometry().getCoordinates();
            const d = (x - center[0]) ** 2 + (y - center[1]) ** 2;
            if (d < bestDist) {
                bestDist = d;
                best = feature;
            }
        }
        infoPreview = best ? { key: best.get('key'), feature: best } : null;
        return best ? infoEntryOf(best, true, true) : null;
    }

    function setInfoHover(target) {
        const places = paints.infoSettings()?.places === true;
        let next = null;
        if (target?.key) next = target;
        else if (target && typeof target.get === 'function') {
            const role = target.get('role');
            const kind = target.get('kind');
            const cacheKind = kind !== KIND_PLACE && kind !== KIND_BASE;
            if ((role === 'stop' || role === 'fan') && (cacheKind || places) && !target.get('stackKeys')) {
                next = { key: target.get('key'), feature: target };
            }
        }
        if ((next?.key ?? null) === (infoHover?.key ?? null) && next?.feature === infoHover?.feature) return;
        infoHover = next;
        const info = paints.infoSettings();
        if (studioOpen() || (info.near !== 'none' && infoEnabled(info))) parcoursLayer?.changed();
    }

    function restInfoEntries(info, studio) {
        const source = parcoursLayer?.getSource();
        if (!source || S().clock?.running) return [];
        if (!studio) infoPreview = null;
        let first = null;
        if (infoHover?.key) {
            const stop = deps.stopByKey(infoHover.key);
            let feature = infoHover.feature && source.hasFeature(infoHover.feature) ? infoHover.feature : null;
            if (!feature && stop) {
                feature = stopFeatureFor(stop);
                if (feature) infoHover = { key: infoHover.key, feature };
            }
            if (!stop) infoHover = null;
            if (stop && feature && !feature.get('stacked')) {
                first = { stop, coords: feature.getGeometry().getCoordinates(), alpha: 1, force: true };
            }
        }
        // Studio ouvert : fiche coupée (« nulle part ») — le survol et la
        // fiche épinglée montrent quand même le rendu en cours de réglage.
        const mode = studio && info.near === 'none' ? 'current' : info.near;
        if (mode === 'current') {
            if (first) return [first];
            if (!studio) return [];
            const preview = previewInfoEntry(info.places);
            return preview ? [preview] : [];
        }
        const entries = source.getFeatures()
            .filter((f) => infoFeatureEligible(f, info.places))
            .sort((a, b) => (a.get('index') ?? 0) - (b.get('index') ?? 0))
            .map((f) => infoEntryOf(f))
            .filter((entry) => entry && entry.stop.key !== first?.stop.key
                && (entry.stop.infoCard === 'force' || infoFilterPass(entry.stop, info)))
            .map((entry) => (entry.stop.infoCard === 'force' ? { ...entry, force: true } : entry));
        entries.sort((a, b) => (b.force === true) - (a.force === true));
        return first ? [first, ...entries] : entries;
    }

    function drawRestInfo(event) {
        const info = paints.infoSettings();
        restInfo = { near: [], hidden: 0, preview: null, fixed: null };
        const studio = studioOpen() && !S().clock?.running;
        if (!studio && (!infoEnabled(info) || info.near === 'none')) return;
        const entries = restInfoEntries(info, studio);
        // Même sans entrée (fin de survol) : la lecture laisse finir le
        // fondu de sortie de la dernière fiche.
        const out = deps.drawInfoLabels(event, entries, info);
        const preview = entries.find((entry) => entry?.preview);
        // Cartouche d'exemple du studio : après les fiches voisines pour
        // passer dessus, comme en lecture. L'étape épinglée sert d'étape en
        // cours — aucune n'existe au repos.
        let fixed = null;
        if (studio && info.fixed !== 'none') {
            const sample = previewInfoEntry(info.places);
            fixed = sample ? deps.drawInfoFixedPreview?.(event, sample.stop, info) || null : null;
        }
        restInfo = {
            ...out,
            preview: preview && out.near.includes(preview.stop.key) ? preview.stop.key : null,
            fixed,
        };
    }

    // Lignes de la liste correspondant à un point du plan (toutes celles
    // d'une base : elle n'est dessinée qu'une fois).
    // Trajet survolé sur la carte (`legKey`) : sa ligne de trajet.
    function highlightRowsFor(feature, legKey = null) {
        const rows = [];
        const box = el('parcoursStops');
        if (legKey && box) {
            const row = box.querySelector(`.parcours-leg[data-leg-key="${CSS.escape(legKey)}"]`);
            if (row) rows.push(row);
        }
        if (feature && box) {
            // Une pile : les lignes de toutes ses étapes.
            const keys = feature.get('stackKeys') || [feature.get('key')];
            const placeId = feature.get('placeId');
            for (const row of box.querySelectorAll('.parcours-stop')) {
                if (keys.includes(row.dataset.stopKey) || (placeId != null && row.dataset.placeId === String(placeId))) {
                    rows.push(row);
                }
            }
        }
        for (const row of mapHoverRows) if (!rows.includes(row)) row.classList.remove('is-map-hover');
        for (const row of rows) row.classList.add('is-map-hover');
        mapHoverRows = rows;
    }

    // Mode effectif d'un trajet de la journée (le même que la ligne de trajet
    // de la liste et la tête de lecture).
    function legModeOf(day, from, to, overrides) {
        const leg = (day.legs || []).find((l) => l.from === from.key && l.to === to.key) || null;
        const path = leg?.routed ? null : (deps.trackPathOf?.(`${from.key}>${to.key}`) || null);
        const forced = forcedLegMode(overrides, from.key, to.key);
        return pairTravelMode(from, to, { leg, path, forced, softMode: S().ordered?.softMode });
    }

    function renderLayer({ fit = false } = {}) {
        const { ordered, inputs } = S();
        const layer = ensureLayer();
        if (!layer) return;
        // Plan refait : une bulle ouverte décrirait l'état d'avant.
        deps.hidePopup();
        const source = layer.getSource();
        source.clear();
        hoveredFeature = null;
        hoveredStop = null;
        fan = null;
        // Parcours changé ou étapes disparues : le tracé en cours n'a plus
        // de sens.
        if (drawing && (!ordered || !drawEnds())) cancelLegDraw();
        if (!ordered) return;
        const features = [];
        // Traces GPS et tracés prévus : features mémoïsées sur l'objet
        // trace/tracé (parcours_plan_features.mjs) — leur géométrie
        // reprojetée, jusqu'à des dizaines de milliers de points, n'est pas
        // refaite à chaque geste. Ajoutées aux mêmes rangs qu'avant, le
        // dessin est inchangé.
        for (const track of inputs?.tracks || []) features.push(...buildTrackFeatures(track));
        // Tracés prévus (GPX sans heures) : fin pointillé vert, sous le plan —
        // les trajets qui les suivent sont dessinés par-dessus.
        for (const route of inputs?.planned || []) features.push(...buildPlannedFeatures(route));
        // Aux couleurs des modes : une ligne par trajet, de la couleur de son
        // mode (celui de la liste des étapes) ; sinon une par jour. Chaque
        // trajet suit son chemin connu — portion de trace GPS, itinéraire
        // déjà calculé ou ligne brisée par ses points de passage
        // (`legPathOf`, celui de la lecture) —, l'arc d'un vol, la ligne
        // droite à défaut : le plan au repos montre ce que la vidéo parcourra.
        //
        // Chaque ligne porte `legs` : [{ key, from, to, start, end }], le
        // trajet de chaque portion (indices de sommets) — glisser le tracé y
        // retrouve le trajet visé (`legAtPixel`).
        const flights = new Set(ordered.days.flatMap((day) => day.legs || [])
            .filter(isFlight).map((leg) => `${leg.from}>${leg.to}`));
        const arcPoints = [];   // le cadrage les prend en compte
        const arcCoords = (from, to) => {
            const arc = flightArc(from, to);
            if (arc) arcPoints.push(...arc.map(([lon, lat]) => ({ lon, lat })));
            return arc;
        };
        const legCoords = (from, to) => {
            const key = `${from.key}>${to.key}`;
            const path = deps.legPathOf?.(key);
            if (path && path.length >= 2) return path;
            return (flights.has(key) && arcCoords(from, to)) || [[from.lon, from.lat], [to.lon, to.lat]];
        };
        const lineOf = (coords) => new ol.geom.LineString(coords.map((p) => ol.proj.fromLonLat([p[0], p[1]])));
        const colorBy = paints.stopStyle().trail_color_by;
        const byMode = colorBy === 'mode';
        const byTemp = colorBy === 'temperature';
        const overrides = new Map((inputs?.overrides || []).map((o) => [o.key, o]));
        const viaFeatures = [];
        const legInfo = (from, to) => ({ key: `${from.key}>${to.key}`, from: from.key, to: to.key });
        let lastStop = null;
        for (const day of ordered.days) {
            // La nuit n'est pas un trajet — sauf si son mode a été choisi
            // (vol, train de nuit) : une ligne de la journée d'arrivée.
            if (day.arrivalMode && lastStop && day.stops.length > 0) {
                const to = day.stops[0];
                const coords = (isFlight({ night: true, forced: day.arrivalMode }) && arcCoords(lastStop, to))
                    || [[lastStop.lon, lastStop.lat], [to.lon, to.lat]];
                features.push(new ol.Feature({
                    role: 'line',
                    night: true,
                    date: day.date,
                    mode: byMode ? day.arrivalMode : undefined,
                    legs: [{ key: nightOverrideKey(day.date), from: lastStop.key, to: to.key, start: 0, end: coords.length - 1 }],
                    geometry: lineOf(coords),
                }));
            }
            lastStop = day.stops[day.stops.length - 1] || lastStop;
            if (day.stops.length < 2) continue;
            for (let k = 1; k < day.stops.length; k++) {
                const from = day.stops[k - 1];
                const to = day.stops[k];
                // Repères des points de passage (pas sur une trace : elle
                // prime, ses points seraient sans effet).
                const key = `${from.key}>${to.key}`;
                const via = deps.trackPathOf?.(key) ? null : deps.legViaOf?.(from.key, to.key);
                const offRoad = via ? (deps.viaAutoLines?.(key) || []) : [];
                (via || []).forEach((point, index) => viaFeatures.push(new ol.Feature({
                    role: 'via',
                    legKey: key,
                    from: from.key,
                    to: to.key,
                    index,
                    link: viaLink(point),
                    // Relié en ligne droite : imposé, ou jugé hors des
                    // chemins du service (repère orange).
                    straight: viaLink(point) === 'line' || (viaLink(point) === 'auto' && offRoad.includes(index)),
                    geometry: new ol.geom.Point(ol.proj.fromLonLat([point[0], point[1]])),
                })));
            }
            if (!byMode && !byTemp) {
                const coords = [];
                const legs = [];
                for (let k = 1; k < day.stops.length; k++) {
                    const leg = legCoords(day.stops[k - 1], day.stops[k]);
                    // Jonction de deux trajets au même point : gardé une fois
                    // (une portion de trace peut, elle, finir à côté).
                    const last = coords[coords.length - 1];
                    const same = last && last[0] === leg[0][0] && last[1] === leg[0][1];
                    const startIndex = same ? coords.length - 1 : coords.length;
                    coords.push(...(same ? leg.slice(1) : leg));
                    legs.push({ ...legInfo(day.stops[k - 1], day.stops[k]), start: startIndex, end: coords.length - 1 });
                }
                features.push(new ol.Feature({ role: 'line', date: day.date, legs, geometry: lineOf(coords) }));
                continue;
            }
            for (let k = 1; k < day.stops.length; k++) {
                const from = day.stops[k - 1];
                const to = day.stops[k];
                const coords = legCoords(from, to);
                features.push(new ol.Feature({
                    role: 'line',
                    date: day.date,
                    mode: byMode ? legModeOf(day, from, to, overrides) : undefined,
                    temp: byTemp ? (deps.legTemp(`${from.key}>${to.key}`) ?? undefined) : undefined,
                    legs: [{ ...legInfo(from, to), start: 0, end: coords.length - 1 }],
                    geometry: lineOf(coords),
                }));
            }
        }
        // Trace en cours de coupe : sous les points de passage et les étapes.
        features.push(...trimFeaturesFor(inputs));
        features.push(...viaFeatures);
        // Parkings proposés par les fiches, sous les étapes : un même parking
        // cité plusieurs journées n'est dessiné qu'une fois.
        for (const parking of deps.parkingSuggestions?.() || []) {
            features.push(new ol.Feature({
                role: 'parkingSuggest',
                name: parking.name || '',
                lat: parking.lat,
                lon: parking.lon,
                days: parking.days,
                geometry: new ol.geom.Point(ol.proj.fromLonLat([parking.lon, parking.lat])),
            }));
        }
        // Points ensuite, du dernier au premier : le n° 1 est dessiné
        // au-dessus quand deux étapes se recouvrent. Une base n'est dessinée
        // qu'une fois, un parking aussi (son retour n'a pas de point à lui).
        const labels = paints.currentStopLabels();
        const seen = new Set();
        for (const stop of [...parcoursStops(ordered)].reverse()) {
            if (stop.returnOf && stop.kind !== KIND_BASE) continue;
            const id = stop.kind === KIND_BASE ? `base:${stop.placeId}` : stop.key;
            if (seen.has(id)) continue;
            seen.add(id);
            features.push(new ol.Feature({
                role: 'stop',
                key: stop.key,
                placeId: stop.placeId ?? null,
                kind: stop.kind,
                type: stop.type || '',
                index: stop.index,
                label: labels.get(stop.key) || '',
                favorite: !!stop.favorite,
                category: stop.category || 'other',
                icon: stop.icon || null,
                geometry: new ol.geom.Point(ol.proj.fromLonLat([stop.lon, stop.lat])),
            }));
        }
        // Point provisoire du formulaire de pose : du clic sur la carte à la
        // validation (ou l'annulation), pour que le clic ne semble pas
        // perdu.
        const draft = placeForm.draft();
        if (draft) {
            const draftCategory = el('parcoursPlaceCategory')?.value || 'other';
            features.push(new ol.Feature({
                role: 'draft',
                kind: el('parcoursPlaceKind')?.value || KIND_PLACE,
                category: draftCategory,
                icon: draftCategory === 'custom' ? placeForm.draftIcon() : null,
                geometry: new ol.geom.Point(ol.proj.fromLonLat([draft.lon, draft.lat])),
            }));
        }
        source.addFeatures(features);
        // Repère armé disparu du plan (autre parcours, étape exclue…).
        if (armed && !features.some(isArmedFeature)) disarmMove();
        markArmed();
        if (fit) {
            const extent = parcoursExtent([...parcoursStops(ordered), ...arcPoints]);
            if (extent) fitParcours(extent);
        }
        updateStacks();
        drawPhotoFocus();
    }

    // Cadrage posé par la page : tant que la vue n'a pas bougé depuis, un
    // changement de taille de la carte (disposition, séparateur, fenêtre) le
    // refait — sinon des étapes restaient coupées aux bords. Une vue déplacée
    // par l'utilisateur, ou une lecture en cours, n'est jamais recadrée.
    let fitted = null;   // { extent (lon/lat), center, resolution }
    let refitBound = false;

    function fitParcours(lonLatExtent) {
        const map = deps.getMap();
        const size = map?.getSize();
        if (!map || !size || !size[0] || !size[1]) return;
        const extent = ol.proj.transformExtent(lonLatExtent, 'EPSG:4326', 'EPSG:3857');
        const view = map.getView();
        view.fit(extent, { padding: [60, 60, 60, 60], maxZoom: FIT_MAX_ZOOM, size });
        fitted = { extent: lonLatExtent, center: view.getCenter(), resolution: view.getResolution() };
        if (!refitBound) {
            refitBound = true;
            map.on('change:size', refitAfterResize);
        }
    }

    function refitAfterResize() {
        if (!fitted || S().clock.running) return;
        const view = deps.getMap()?.getView();
        const center = view?.getCenter();
        const untouched = center && view.getResolution() === fitted.resolution
            && center[0] === fitted.center[0] && center[1] === fitted.center[1];
        if (!untouched) {
            fitted = null;
            return;
        }
        fitParcours(fitted.extent);
    }

    return {
        render: renderLayer,
        fit: fitParcours,
        popupAt: parcoursPopupAt,
        // Remplissage de la bulle d'une étape, sorti pour la vue 3D : le
        // hit-test y est celui de la carte 3D, le contenu est le même.
        fillStopBubble,
        setVisible: (visible) => {
            parcoursLayer?.setVisible(visible);
            focusLayer?.setVisible(visible);
            if (!visible) cancelStopPick();
        },
        setPhotoFocus,
        photoFocus: () => (photoFocus ? { ...photoFocus, drawn: focusLayer?.getSource().getFeatures().map((f) => f.get('role')).sort() || [] } : null),
        pickStop,
        cancelStopPick,
        stopPicking: () => !!stopPick,
        infoState: () => ({ ...restInfo, hover: infoHover?.key ?? null }),
        refreshInfo: () => parcoursLayer?.changed(),
        layer: () => parcoursLayer,
        fan: () => fan,
        closeFan,
        setHoveredStop,
        setSelectedKeys,
        isSelectedFeature,
        pruneHoverRows: () => { mapHoverRows = mapHoverRows.filter((row) => row.isConnected); },
        hoveredFeature: () => hoveredFeature,
        armedMove: () => (armed ? { ...armed } : null),
        viaState,
        // Trajet ouvert dans la liste (« from>to », null : aucun) : mis en
        // évidence sur le plan.
        setPickedLeg,
        // Coupe d'une trace (panneau Traces GPS) : partie choisie sur le plan.
        setTrackTrim,
        trimState,
        legFocus: () => [...focusedLegKeys()].sort(),
        startLegDraw,
        cancelLegDraw,
        drawState: () => (drawing ? {
            from: drawing.from,
            to: drawing.to,
            base: drawing.baseVia.map((p) => [...p]),
            points: drawing.points.map((p) => [...p]),
            snap: drawSnap,
        } : null),
        hoverRows: () => mapHoverRows,
    };
}
