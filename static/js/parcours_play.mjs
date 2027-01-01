// Dessin de la lecture du parcours : trait parcouru et trajet en cours,
// géocacheur (pastille ou pictogramme), étapes atteintes (pastilles ou
// numéros, piles mémorisées, anneau de l'étape en cours, atténuation du
// passé, aperçu pâle de la suite), lieux et bases, nuit, cartons de jour et
// de fin, crédits des itinéraires, cartes postales des photos. Deux couches
// dédiées (`parcours-trail`, `parcours-head`) repeignent à chaque image en
// postrender, à la position fractionnaire `currentQ` du moteur.
//
// Chargement des photos de la lecture : vignettes (épinglables à tout
// moment), pleine taille seulement près de la tête (PHOTO_AHEAD/BEHIND_Q) ;
// `photosReady` attend le décodage avant la première image d'un
// enregistrement. `previewPhoto` cale une lecture en pause sur une photo.
//
// État lu par injection : moteur (`clock`, `currentQ`), chronologie,
// réglages de lecture et d'affichage photo, étapes projetées, photos et
// rattachements (`getState`). Peintures d'étapes partagées avec le plan via
// `paints` (parcours_paints.mjs). Caméra, couches du plan et attribution des
// itinéraires restent dans parcours_data.js (deps).
import { KIND_BASE, KIND_PLACE, CONFIDENCE_ANCHORED, isCountedStop } from './parcours_reconstruct.mjs';
import { defaultGcColors } from './gc_colors.js';
import {
    HEAD_PICTOGRAM,
    dayCardAt,
    dayRecapAt,
    openCardAt,
    dayStats,
    endCardAt,
    formatClock,
    headAt,
    headModeAt,
    isEstimatedLeg,
    isPlainNight,
    legPoints,
    legTravelMode,
    nightLevelAt,
    reachedIndex,
    sceneTimingOptions,
    slicePolylineAtFractions,
    trailAt,
} from './parcours_timeline.mjs';
import {
    CURRENT_RING_PERIOD,
    EMPHASIS_SYMBOLS,
    PARCOURS_EMPHASIS_KINDS,
    SPARKLE_GLYPH,
    contrastTextColor,
    currentRingRadius,
    dayColor,
    emphasisEffect,
    hexToRgba,
    playPhase,
    stopEmphasisKinds,
    stopPopScale,
    trailColorFor,
} from './parcours_style.mjs';
import { MODE_ICONS } from './parcours_modes.mjs';
import { STACK_DISTANCE, stackLabel, stackStops } from './parcours_stack.mjs';
import { cameraOffsets, favoritePhotoIds, photoClock, photoTimeTrusted } from './parcours_photos.mjs';
import {
    PHOTO_FADE_Q,
    PHOTO_LAYOUT_NONE,
    cardPhotos as pickCardPhotos,
    isPanorama,
    photoAspect,
    photoCaptionText,
    photoCropRect,
    photoFlashesAt,
    photoFrameAt,
    photoSlots,
    recapSheetLayout,
} from './parcours_photo_layout.mjs';
import {
    drawPhotoCard, drawPhotoLeader, drawPhotoMedallion, drawPinBadge, drawShutterFlash,
} from './parcours_photo_draw.mjs';
import { composeTransform } from './travel_trail.mjs';
import {
    clearFixedPosition, createInfoVisibility, currentInfo, fixedInfoScale, infoContent, infoEnabled, infoFilterPass, placeInfoLabels,
    secondsToQuanta,
} from './parcours_info.mjs';
import { drawInfo, drawInfoLeader, infoFontFamily, infoLayout } from './parcours_info_draw.mjs';
import { cardAnchorY, cardAppearance, cardLines, cardShowsPhotos } from './parcours_cards.mjs';
import { cardLayout, drawCardBox } from './parcours_cards_draw.mjs';
import {
    badgeLayout, drawTemperatureLegend, drawUmbrella, drawWeatherBadge, temperatureLegendLayout,
} from './parcours_weather_draw.mjs';
import { temperatureTrailSegmentTones, toDisplayUnit } from './parcours_weather.mjs';
import { createPuffs, drawAir, drawGround, drawLight } from './parcours_ambience_draw.mjs';
import { dateOfDayIndex } from './evolution_timeline.mjs';
import { formatDay, formatKm, formatRange, stopLabel, stopsCountText } from './parcours_labels.mjs';
import { slotLabels } from './parcours_tbar.mjs';
import { t } from './notifications.js';
import { CONFIG } from './init.js';

const PLAY_TRAIL_Z_INDEX = 1000;
const PLAY_HEAD_Z_INDEX = 1050;

const NIGHT_ALPHA = 0.5;
// Étapes passées : plus transparentes et un peu plus petites ; aperçu de la
// suite : à peine visibles. Variantes d'un style, gardées tant qu'il vit.
const DIM_PAST = { opacity: 0.4, scale: 0.85 };
const DIM_PREVIEW = { opacity: 0.3, scale: 0.8 };

// Styles du trait d'une journée : trajet, nuit (pointillés fins), trajet
// estimé (option, pointillés).
const TRAIL_KINDS = ['night', 'estimated', 'day'];

// Pictogrammes de la tête : glyphes de Tabler Icons lus dans la feuille de
// style (le sous-ensemble ne garde que les icônes citées dans le code).
const HEAD_ICON_CLASSES = Object.freeze({ ...MODE_ICONS, night: 'ti-moon' });

// deps : { getState, paints, quantumBase, tablerGlyph, bindCamera,
//   syncAttribution, routeCredit, getMap, isRecording, previewState,
//   startPreview, seekTo, onInfoHidden, weather }
export function createParcoursPlayDraw(deps) {
    const S = () => deps.getState();
    const paints = deps.paints;
    // Résolue dans la couche UI météo, jamais dans les modules de calcul ni
    // de dessin : la conversion ne concerne que la frontière d'affichage.
    const temperatureUnit = () => deps.weather.temperatureUnit?.() || 'c';

    // Requête « prefers-reduced-motion », mémoïsée (même motif que mapgl.js,
    // qui ne peut pas être importé ici) : en aperçu, les effets d'arrivée
    // s'adoucissent — anneau fixe, pas d'envol de cœurs, pastilles à taille
    // pleine, photos qui entrent au fondu et sans Ken Burns. Jamais en
    // capture : la vidéo garde le dynamisme complet.
    let motionQuery;
    function reducedMotion() {
        if (motionQuery === undefined) {
            try {
                motionQuery = (typeof window !== 'undefined' && typeof window.matchMedia === 'function')
                    ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
            } catch (_) {
                motionQuery = null;
            }
        }
        return !deps.isRecording() && !!motionQuery?.matches;
    }

    let playTrailLayer = null;
    let playHeadLayer = null;

    // Trait de la lecture (thème, `points.parcours_style`) : `color` avec son
    // opacité pour le trait, `solid` sans, pour le géocacheur. Aux couleurs
    // des journées, celle de la journée `dayIndex` ; aux couleurs des modes,
    // celle du mode (legTravelMode — la nuit garde la couleur unique) ; aux
    // couleurs des températures, celle du trajet (`tone`, trailColorFor).
    function trailOptions(dayIndex = 0, tone = null) {
        const style = paints.stopStyle();
        const solid = trailColorFor(style, dayIndex, tone);
        return {
            color: hexToRgba(solid, style.trail_opacity / 100),
            solid,
            width: style.trail_width,
        };
    }

    // Journée d'un trajet : celle de son arrivée — la nuit prend la couleur
    // du lendemain.
    function legDayIndex(leg) {
        return paints.dayIndexes().byKey.get(S().timeline?.stops[leg.to]?.key) ?? 0;
    }

    // Journée du géocacheur : celle du trajet en cours, sinon de la dernière
    // étape atteinte.
    function headDayIndex(current) {
        const { timeline, currentQ } = S();
        if (current) return legDayIndex(timeline.legs[current.leg]);
        // Dernière étape atteinte par bissection (reachedIndex), comme
        // partout ailleurs — le balayage linéaire coûtait O(n) à chaque
        // image de visite ou de nuit.
        const reached = reachedIndex(timeline, currentQ);
        return paints.dayIndexes().byKey.get(timeline.stops[reached]?.key) ?? 0;
    }

    // Mode ou température du trajet d'index `legIndex`, selon ce qui donne sa
    // couleur au trait (null : ni l'un ni l'autre ne distingue les trajets).
    function legTone(legIndex) {
        const by = paints.stopStyle().trail_color_by;
        if (by === 'temperature') return deps.weather.legTemp(legIndex);
        return by === 'mode' ? legTravelMode(S().timeline, legIndex) : null;
    }

    // La même chose pour le géocacheur : la température du moment.
    function headTone() {
        return paints.stopStyle().trail_color_by === 'temperature' ? deps.weather.tempAt(S().currentQ) : frame().mode;
    }

    // Tonalités des tronçons d'un trajet en mode température. Mémoïsées par
    // objet trajet et révision météo : la reconstruction des groupes suit la
    // même révision, et la piste (coûteuse) n'est pas relue à chaque image
    // pour le trajet en cours.
    const toneSegmentsMemo = new WeakMap();
    function legTemperatureTones(legIndex) {
        const leg = S().timeline?.legs[legIndex];
        if (!leg || leg.night) return null;
        const revision = deps.weather.revision();
        const memoed = toneSegmentsMemo.get(leg);
        if (memoed?.revision === revision) return memoed.tones;
        const tones = temperatureTrailSegmentTones(leg, (q) => deps.weather.tempAt(q));
        toneSegmentsMemo.set(leg, { revision, tones });
        return tones;
    }

    function legToneSegments(legIndex) {
        return paints.stopStyle().trail_color_by === 'temperature' ? legTemperatureTones(legIndex) : null;
    }

    // Des tronçons tous à la même tonalité (tout manquant compris) dessinent
    // exactement la même couleur : inutile de payer leur découpe.
    function tonesVary(tones) {
        return !!tones?.some((tone) => tone !== tones[0]);
    }

    // Cumul de distance réelle aligné sur la polyligne lon/lat. Les chemins
    // le portent déjà ; la ligne droite de repli a deux points et la distance
    // du trajet — jamais une mesure cartésienne projetée (Mercator n'est pas
    // affine en latitude).
    function legDistanceCumulative(leg, coords) {
        if (Array.isArray(leg?.cum) && leg.cum.length === coords?.length) return leg.cum;
        if (coords?.length === 2 && Number.isFinite(leg?.km) && leg.km > 0) return [0, leg.km];
        return null;
    }

    // Chemin lon/lat d'un trajet, exactement celui que `legPoints` suit :
    // découper en géographique puis projeter garde le bout du trait sous la
    // tête, y compris sur une longue ligne droite en latitude.
    function legGeoCoords(timeline, leg) {
        if (leg?.path?.length >= 2) return leg.path;
        const from = timeline?.stops?.[leg.from];
        const to = timeline?.stops?.[leg.to];
        return from && to ? [[from.lon, from.lat], [to.lon, to.lat]] : [];
    }

    function projectPieces(pieces) {
        return pieces.map((piece) => piece.map((p) => ol.proj.fromLonLat(p)));
    }

    function trailStyle(kind, dayIndex, tone = null) {
        const { color, width } = trailOptions(dayIndex, tone);
        return paints.cachedStyle(`trail:${kind}:${color}`, () => {
            if (kind === 'night') {
                return new ol.style.Style({ stroke: new ol.style.Stroke({ color, width: Math.max(1, width * 0.6), lineDash: [width * 2, width * 2] }) });
            }
            return new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color, width, lineCap: 'round', lineJoin: 'round',
                    lineDash: kind === 'estimated' ? [width * 2.5, width * 2] : undefined,
                }),
            });
        });
    }

    function legKind(leg, dashed) {
        return isPlainNight(leg) ? 'night' : (dashed && isEstimatedLeg(leg) ? 'estimated' : 'day');
    }

    function ensureLayers() {
        const map = deps.getMap();
        if (!map) return;
        if (!playTrailLayer) {
            playTrailLayer = new ol.layer.Vector({ source: new ol.source.Vector(), zIndex: PLAY_TRAIL_Z_INDEX });
            playTrailLayer.set('name', 'parcours-trail');
            playTrailLayer.on('postrender', drawPlayTrail);
            playHeadLayer = new ol.layer.Vector({ source: new ol.source.Vector(), zIndex: PLAY_HEAD_Z_INDEX });
            playHeadLayer.set('name', 'parcours-head');
            // Vue 3D (parcours_3d.js) : seule couche OpenLayers gardée
            // visible — elle peint les calques 2D par-dessus la carte 3D.
            playHeadLayer.set('survol3dKeep', true);
            playHeadLayer.on('postrender', drawPlayHead);
        }
        const layers = map.getLayers().getArray();
        if (!layers.includes(playTrailLayer)) map.addLayer(playTrailLayer);
        if (!layers.includes(playHeadLayer)) map.addLayer(playHeadLayer);
        playTrailLayer.setVisible(true);
        playHeadLayer.setVisible(true);
        deps.bindCamera(map);
        deps.syncAttribution();
    }

    function hideLayers() {
        playTrailLayer?.setVisible(false);
        playHeadLayer?.setVisible(false);
    }

    function layersVisible() {
        return !!(playTrailLayer?.getVisible() && playHeadLayer?.getVisible());
    }

    // Trait parcouru : trajets terminés, puis la part faite du trajet en
    // cours. La nuit (d'une journée à la suivante) en pointillés.
    //
    // Les trajets terminés sont regroupés par style — nature du trajet et,
    // aux couleurs des journées, journée ; aux couleurs des modes ou des
    // températures, mode ou température — en MultiLineString persistants,
    // allongés à mesure que la lecture avance : une géométrie par style à
    // l'image au lieu d'une LineString par trajet (des centaines de trajets
    // routés recréés à chaque image sinon).
    let trailGroups = null;
    const currentLegGeom = new ol.geom.LineString([]);
    // Tronçons du trajet en cours en mode température : géométries persistantes
    // réécrites à chaque image (24 au plus), jamais recréées.
    const currentToneGeoms = [];
    // Dernier découpage dessiné, pour le relevé de test (tonalités, pas de
    // géométrie — les coordonnées vivent dans les objets OL).
    let currentTrailPieces = [];
    const headPoint = new ol.geom.Point([0, 0]);
    // Point de travail des dessins immédiats (étapes, PF, lieux) : un seul
    // objet repositionné, là où l'image en allouait un par fonction.
    const scratchPoint = new ol.geom.Point([0, 0]);

    function doneTrailGroups(done) {
        const { timeline, playback } = S();
        const colorBy = paints.stopStyle().trail_color_by;
        const byDay = colorBy === 'day';
        // Températures reçues ou corrigées en cours de lecture.
        const weather = colorBy === 'temperature' ? deps.weather.revision() : 0;
        if (!trailGroups || trailGroups.timeline !== timeline || trailGroups.dashed !== playback.estimated_dashed
                || trailGroups.colorBy !== colorBy || trailGroups.weather !== weather) {
            trailGroups = { timeline, dashed: playback.estimated_dashed, colorBy, weather, done: 0, groups: new Map() };
        }
        // Retour en arrière dans la lecture : tout se refait depuis le début.
        if (done < trailGroups.done) {
            trailGroups.done = 0;
            trailGroups.groups.clear();
        }
        for (let k = trailGroups.done; k < done; k++) {
            const leg = timeline.legs[k];
            // Trajet sur une trace GPS ou un itinéraire : le vrai chemin,
            // sinon la ligne droite.
            const coords = S().legProjected[k] || [S().projected[leg.from], S().projected[leg.to]];
            const kind = legKind(leg, trailGroups.dashed);
            const dayIndex = byDay ? legDayIndex(leg) : 0;
            const addPiece = (piece, tone) => {
                if (!piece || piece.length < 2) return;
                const key = `${kind}:${dayIndex}:${tone}`;
                let g = trailGroups.groups.get(key);
                if (!g) {
                    g = { kind, dayIndex, tone, coords: [], geom: new ol.geom.MultiLineString([]) };
                    trailGroups.groups.set(key, g);
                }
                g.coords.push(piece);
                g.geom.setCoordinates(g.coords);
            };
            // Mode température : découpage régulier du trajet, chaque tronçon
            // à la température de son milieu. Hors de ce mode (et la nuit,
            // sans température), un trajet reste une seule ligne comme avant.
            const tones = colorBy === 'temperature' && !leg.night ? legToneSegments(k) : null;
            if (tones?.length) {
                const bounds = tones.map((_, i) => i / tones.length).concat(1);
                if (tones.length > 1 && tonesVary(tones)) {
                    const geoCoords = legGeoCoords(timeline, leg);
                    const pieces = slicePolylineAtFractions(geoCoords, bounds, legDistanceCumulative(leg, geoCoords));
                    if (pieces.length === tones.length) projectPieces(pieces).forEach((piece, i) => addPiece(piece, tones[i]));
                    else addPiece(coords, tones[0]);
                } else {
                    addPiece(coords, tones[0]);
                }
            } else {
                addPiece(coords, legTone(k));
            }
        }
        trailGroups.done = done;
        return trailGroups;
    }

    // Portion dessinée du trajet en cours, découpée aux bornes FIXES de ses
    // segments de température : segments complets, puis le segment actif
    // tronqué à `progress`. La tonalité du segment actif reste celle de son
    // milieu sur le trajet entier — elle ne glisse donc pas pendant que la
    // portion grandit, et elle rejoint sans saut celle du trajet terminé.
    function currentTemperaturePieces(geoCoords, leg, progress, tones) {
        if (!tones?.length) return null;
        const end = Math.min(1, Math.max(0, progress));
        if (!(end > 0)) return [];
        if (tones.length === 1 || !tonesVary(tones)) {
            // Même une couleur unique est tronquée sur le chemin COMPLET avec
            // le cumul réel : découper la polyligne déjà partielle avec ce
            // cumul mesurerait les fractions sur une autre longueur.
            const pieces = slicePolylineAtFractions(geoCoords, [0, end], legDistanceCumulative(leg, geoCoords));
            return pieces.length ? [{ segment: 0, tone: tones[0], coords: projectPieces(pieces)[0] }] : [];
        }
        const bounds = [0];
        for (let i = 1; i < tones.length; i++) {
            const f = i / tones.length;
            if (f < end - 1e-12) bounds.push(f);
        }
        bounds.push(end);
        const pieces = slicePolylineAtFractions(geoCoords, bounds, legDistanceCumulative(leg, geoCoords));
        if (!pieces.length) return [];
        return projectPieces(pieces).map((piece, i) => ({ segment: i, tone: tones[Math.min(i, tones.length - 1)], coords: piece }));
    }

    function drawPlayTrail(event) {
        const { clock, timeline, currentQ, playback, projected, legProjected } = S();
        if (!clock.running || !timeline) return;
        const context = ol.render.getVectorContext(event);
        const { done, current } = frame().trail;
        const { groups } = doneTrailGroups(done);
        // Nuits sous les trajets estimés, eux-mêmes sous les trajets réels.
        for (const kind of TRAIL_KINDS) {
            for (const g of groups.values()) {
                if (g.kind !== kind || !g.coords.length) continue;
                context.setStyle(trailStyle(kind, g.dayIndex, g.tone));
                context.drawGeometry(g.geom);
            }
        }
        if (current) {
            const leg = timeline.legs[current.leg];
            const kind = legKind(leg, playback.estimated_dashed);
            const dayIndex = legDayIndex(leg);
            const tones = paints.stopStyle().trail_color_by === 'temperature' && !leg.night ? legToneSegments(current.leg) : null;
            // Hors découpe par température seulement : la portion déjà
            // projetée (ou le chemin complet à la fin) suffit comme avant.
            const coords = tones ? null : (current.progress >= 1
                ? (legProjected[current.leg] || [projected[leg.from], projected[leg.to]])
                : legPoints(timeline, current.leg, current.progress).map((p) => ol.proj.fromLonLat(p)));
            // La découpe par tonalité part du chemin géographique COMPLET :
            // son cumul réel ne correspond pas aux sommets de la polyligne
            // déjà tronquée, et la projection ne s'y prête qu'après la coupe.
            const pieces = tones ? currentTemperaturePieces(legGeoCoords(timeline, leg), leg, current.progress, tones) : null;
            if (pieces?.length) {
                currentTrailPieces = pieces.map(({ segment, tone }) => ({ segment, tone }));
                pieces.forEach((piece, i) => {
                    if (!currentToneGeoms[i]) currentToneGeoms[i] = new ol.geom.LineString([]);
                    context.setStyle(trailStyle(kind, dayIndex, piece.tone));
                    currentToneGeoms[i].setCoordinates(piece.coords);
                    context.drawGeometry(currentToneGeoms[i]);
                });
            } else if (!pieces) {
                const tone = legTone(current.leg);
                currentTrailPieces = [{ segment: 0, tone }];
                context.setStyle(trailStyle(kind, dayIndex, tone));
                currentLegGeom.setCoordinates(coords);
                context.drawGeometry(currentLegGeom);
            } else {
                currentTrailPieces = [];
            }
        } else {
            currentTrailPieces = [];
        }
    }

    // La nuit (assombrissement), les bases (toujours) et les lieux déjà
    // atteints, le géocacheur, puis la carte postale, le carton du jour et
    // les crédits des itinéraires (vidéo).
    // Projection d'un point de carte (coordonnées OpenLayers) vers les pixels
    // du canevas de l'image : celle d'OpenLayers, ou, en vue 3D, celle de la
    // carte 3D (`deps.project3d()` → [lon, lat] → px CSS, relief compris).
    // null : point hors projection.
    function pixelMapper(event) {
        const ratio = event.frameState.pixelRatio || 1;
        const project3d = deps.project3d?.();
        if (project3d) {
            return (coords) => {
                if (!coords) return null;
                const p = project3d(ol.proj.toLonLat(coords));
                return p ? [p[0] * ratio, p[1] * ratio] : null;
            };
        }
        const m = composeTransform(event.inversePixelTransform, event.frameState.coordinateToPixelTransform);
        return (coords) => (coords
            ? [m[0] * coords[0] + m[2] * coords[1] + m[4], m[1] * coords[0] + m[3] * coords[1] + m[5]]
            : null);
    }

    // Flashs de découverte en vue 3D (lot 6) : la couche WebGL qui les joue
    // en 2D y est masquée — ils sont dessinés ici en canvas, aux positions
    // projetées, quand la vue 3D est active. Paramétrie de flash_styles.js :
    // rayon easeOut(progress) × taille/2 + taille/10, opacité easeOut
    // inverse, contour 2 px. Les modes élaborés (impulsion, implosion, écho,
    // cible, feux d'artifice) sont ramenés au cercle pour l'instant.
    const FLASH_SHAPES = new Set(['circle', 'star', 'sparkle', 'square', 'triangle', 'diamond']);
    const easeOut = (t) => 1 - (1 - t) ** 3;

    function flashFillColor(flash, cacheType, opacity) {
        if (flash?.color_type === 'none') return null;
        if (flash?.color_type === 'gc' && cacheType) {
            const gc = defaultGcColors?.[cacheType];
            if (gc) {
                const rgb = hexToRgb(gc);
                if (rgb) return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${opacity})`;
            }
        }
        const rgb = hexToRgb(flash?.color || '#FF00FF') || { r: 255, g: 0, b: 255 };
        return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${opacity})`;
    }

    function hexToRgb(hex) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
        if (!m) return null;
        const v = parseInt(m[1], 16);
        return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
    }

    // Chemin d'une forme régulière centrée — `inner` donne le rayon interne
    // des étoiles, null pour les polygones simples.
    function regularPath(ctx, x, y, points, radius, inner, rotation = 0) {
        const n = inner ? points * 2 : points;
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
            const r = inner && i % 2 ? inner : radius;
            const angle = inner ? rotation + (i * Math.PI) / points : rotation + (i * 2 * Math.PI) / points;
            const px = x + Math.cos(angle) * r;
            const py = y + Math.sin(angle) * r;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.closePath();
    }

    function drawFlashShape(ctx, mode, x, y, radius, fill, stroke, ratio) {
        ctx.save();
        if (fill) {
            ctx.fillStyle = fill;
        }
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2 * ratio;
        switch (mode) {
        case 'star':
            regularPath(ctx, x, y, 5, radius, radius / 2);
            break;
        case 'sparkle':
            regularPath(ctx, x, y, 4, radius, radius / 4);
            break;
        case 'square':
            regularPath(ctx, x, y, 4, radius, null, Math.PI / 4);
            break;
        case 'triangle':
            regularPath(ctx, x, y, 3, radius, null, -Math.PI / 2);
            break;
        case 'diamond':
            regularPath(ctx, x, y, 4, radius, null);
            break;
        default:
            ctx.beginPath();
            ctx.arc(x, y, radius, 0, Math.PI * 2);
        }
        if (fill) ctx.fill();
        ctx.stroke();
        ctx.restore();
    }

    // Les étapes atteintes dans la fenêtre du flash — durée en ms convertie
    // en quanta au rythme naturel, comme l'avancée du moteur : en pause,
    // `currentQ` est figé et le flash avec.
    function drawPlayFlashes(ctx, toPixel, ratio) {
        const { timeline, currentQ, msPerDay } = S();
        playStopsDrawn.flashes = 0;
        const flash = deps.flashOptions?.();
        if (!flash || !flash.mode || flash.mode === 'none') return;
        const duration = Number(flash.duration) || 0;
        const perDay = Number(msPerDay) || 0;
        if (!duration || !perDay) return;
        const windowQ = duration / perDay;
        const size = Number(flash.size) || 10;
        const mode = FLASH_SHAPES.has(flash.mode) ? flash.mode : 'circle';
        let count = 0;
        for (const stop of timeline.stops) {
            const elapsed = currentQ - stop.q;
            if (elapsed < 0) break;           // quanta croissants
            if (elapsed > windowQ) continue;
            if (!isCountedStop(stop)) continue;
            const px = toPixel(ol.proj.fromLonLat([stop.lon, stop.lat]));
            if (!px) continue;
            const k = Math.min(1, elapsed / windowQ);
            const radius = (easeOut(k) * (size / 2) + size / 10) * ratio;
            const opacity = easeOut(1 - k);
            const fill = flashFillColor(flash, stop.type, opacity);
            drawFlashShape(ctx, mode, px[0], px[1], radius, fill, `rgba(0, 0, 0, ${opacity * 0.8})`, ratio);
            count++;
        }
        playStopsDrawn.flashes = count;
    }

    function drawPlayHead(event) {
        const { clock, timeline, currentQ, playback } = S();
        if (!clock.running || !timeline) return;
        const head = frame().head;
        if (!head) return;
        const ctx = event.context;
        const ratio = event.frameState.pixelRatio || 1;
        const context = ol.render.getVectorContext(event);
        // Vue 3D : étapes, lieux et trait sont ceux de la carte 3D ; ce canevas
        // ne porte que les calques 2D (nuit, géocacheur, photos, fiches,
        // cartons).
        const in3d = Boolean(deps.project3d?.());
        const toPixel = pixelMapper(event);
        if (!in3d) drawPlayStops(context, event.frameState.viewState.resolution, event.frameState.extent);
        else drawPlayFlashes(ctx, toPixel, ratio);
        const level = playback.day_cards ? nightLevelAt(timeline, currentQ) : 0;
        const position = ol.proj.fromLonLat([head.lon, head.lat]);
        const headPx = toPixel(position);
        const ambience = prepareAmbience(ctx, ratio);
        // En vue 3D, la lumière est celle de la carte 3D (lightClock).
        drawLight(ctx, in3d ? null : ambience?.light, { ratio, nightAlpha: NIGHT_ALPHA * level, head: headPx });
        if (ambience) drawGround(ctx, ambience.layers, ambience.options);
        if (!in3d) drawPlayPlaces(context);
        // Aux couleurs des modes : celle du pictogramme (trajet en cours, ou
        // celui qui a mené à l'étape).
        const { solid: color } = trailOptions(headDayIndex(frame().trail.current), headTone());
        playStopsDrawn.headColor = color;
        const glyph = playback.head === HEAD_PICTOGRAM ? headGlyph(frame().mode) : null;
        if (glyph && headPx) {
            drawHeadPictogram(ctx, headPx[0], headPx[1], ratio, color, glyph);
        } else if (in3d) {
            // Simple point, à sa place projetée sur le relief.
            if (headPx) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(headPx[0], headPx[1], 7 * ratio, 0, Math.PI * 2);
                ctx.fillStyle = color;
                ctx.fill();
                ctx.lineWidth = 3 * ratio;
                ctx.strokeStyle = '#ffffff';
                ctx.stroke();
                ctx.restore();
            }
        } else {
            context.setStyle(paints.cachedStyle(`head:${color}`, () => new ol.style.Style({
                image: new ol.style.Circle({
                    radius: 7,
                    fill: new ol.style.Fill({ color }),
                    stroke: new ol.style.Stroke({ color: '#ffffff', width: 3 }),
                }),
            })));
            headPoint.setCoordinates(position);
            context.drawGeometry(headPoint);
        }
        if (ambience) Object.assign(ambienceDrawn, drawAir(ctx, ambience.layers, ambience.options));
        drawHeadUmbrella(ctx, headPx, ratio, glyph ? 14 : 7);
        // Photos mises en page avant les fiches : les miniatures (vignettes
        // posées sur la carte ou dans la bande) passent dessous et sont
        // évitées par les fiches quand une place libre existe ; la carte
        // postale montrée, après le géocacheur, passe au-dessus. Le
        // cartouche fixe sous les cartons.
        const photoFrame = preparePhotoFrame(event);
        // Placées avant les fiches, qui les évitent ; peintes après elles.
        // La pastille météo passe la première : en cas de place rare, la
        // légende des températures s'écarte d'elle, jamais l'inverse.
        prepareWeatherBadge(ctx, ratio);
        prepareTemperatureLegend(ctx, ratio);
        drawPhotoCards(event, photoFrame, true);
        drawInfoNear(event, photoFrame ? photoFrame.cards.filter(isMiniatureCard).map(photoCardRect) : []);
        drawPhotoCards(event, photoFrame, false);
        drawInfoFixed(ctx, ratio);
        paintWeatherBadge(ctx);
        paintTemperatureLegend(ctx);
        drawDayRecap(ctx, ratio);
        cardPhotosDrawn = [];
        drawOpenCard(ctx, ratio);
        drawDayCard(ctx, ratio);
        drawEndCard(ctx, ratio);
        drawRouteCredits(ctx, ratio);
    }

    // Étapes comptées déjà atteintes, dans le rendu du plan : pastilles, ou
    // numéros à côté des points du thème (WebGL, qui apparaissent seuls),
    // sous la nuit. Celles qui se recouvrent au zoom de l'image forment des
    // piles, comme au repos (« 4–5 », puis « 4–6 »…), à la place de leur
    // première étape. Dans l'ordre de la lecture ; une étape qui arrive fait
    // grossir sa pastille — ou sa pile — de rien à sa taille (stopPopScale).
    //
    // Lecture plus lisible (`play_*` du thème) : l'étape en cours entourée
    // d'un anneau qui pulse, les étapes passées atténuées, un aperçu pâle des
    // étapes à venir de la journée — ces deux derniers en rendu
    // « pastilles » : en points du thème, les points WebGL apparaissent
    // seuls.
    let playStopsDrawn = emptyPlayStops();

    // Piles d'étapes atteintes de l'image précédente : `projected` est refait
    // à chaque applyTimeline (invalidation), `fp` empreint les indices
    // atteints.
    let playStacksMemo = { projected: null, fp: -1, resKey: 0, distance: 0, stacks: [], anchors: new Map() };

    function emptyPlayStops() {
        return {
            drawn: 0, popping: 0, headColor: null, piles: [], current: null, ring: null, dimmed: 0, preview: 0, places: 0,
            favorites: 0, dnfMarks: 0, effects: { favorite: 0, dnf: 0 }, pulsing: 0, shaking: 0,
        };
    }

    function reset() {
        playStopsDrawn = emptyPlayStops();
    }

    // État de l'image en cours : trajet, tête, journée et pictogramme à
    // `currentQ`. Quatre dessins (trait, étapes, lieux, tête) les demandent
    // chacun — calculés une fois par image au lieu de relire la chronologie.
    let frameMemo = { timeline: null, q: NaN, trail: null, head: null, day: 0, mode: 'walk' };

    function frame() {
        const { timeline, currentQ } = S();
        if (frameMemo.timeline !== timeline || frameMemo.q !== currentQ) {
            let trail = { done: 0, current: null };
            let head = null;
            let day = 0;
            let mode = 'walk';
            if (timeline) {
                trail = trailAt(timeline, currentQ);
                head = headAt(timeline, currentQ);
                mode = headModeAt(timeline, currentQ);
                if (trail.current) day = timeline.stops[timeline.legs[trail.current.leg].to]?.day ?? 0;
                else {
                    // Journée de la dernière étape atteinte (reachedIndex :
                    // dernière étape à q ≤ currentQ, comme l'ancien balayage).
                    const reached = reachedIndex(timeline, currentQ);
                    if (reached >= 0) day = timeline.stops[reached].day;
                }
            }
            frameMemo = { timeline, q: currentQ, trail, head, day, mode };
        }
        return frameMemo;
    }

    function drawPlayStops(context, resolution, extent = null) {
        const { timeline, currentQ, projected } = S();
        const style = paints.stopStyle();
        const labels = paints.currentStopLabels();
        const themed = style.render === deps.renderTheme;
        const past = themed ? 'normal' : style.play_past;
        const day = frame().day;
        const point = scratchPoint;
        playStopsDrawn = { ...playStopsDrawn, current: null, ring: null, dimmed: 0, preview: 0 };
        if (!themed && style.play_preview) drawPlayPreview(context, day, labels);
        const reached = [];
        const emphIdx = [];
        let fp = 0;
        // Quantas croissants : reachedIndex donne la dernière étape arrivée,
        // le balayage s'arrête là au lieu de lire toute la chronologie.
        const last = reachedIndex(timeline, currentQ);
        for (let i = 0; i <= last; i++) {
            const stop = timeline.stops[i];
            if (isCountedStop(stop)) {
                reached.push(i);
                if (stop.favorite || stop.kind === 'dnf') emphIdx.push(i);
                // Décalage d'un : sinon la première étape atteinte (i = 0)
                // laisserait l'empreinte à 0, comme « aucune étape ».
                fp = ((fp * 31) + (i + 1)) | 0;
            }
        }
        // Regroupement mémorisé : il ne dépend que des étapes atteintes
        // (empreinte), de la résolution et de la distance de pile — une image
        // sans nouvelle étape ni zoom le réutilise tel quel. La résolution
        // est lue par paliers de ~3 % : en zoom continu (caméra qui suit),
        // elle change à chaque image sans que les piles ne bougent
        // visuellement — le regroupement serait sinon refait à chacune.
        const distance = style.size * STACK_DISTANCE;
        const resKey = Math.round(Math.log(resolution) * 32);
        if (playStacksMemo.projected !== projected || playStacksMemo.fp !== fp
            || playStacksMemo.resKey !== resKey || playStacksMemo.distance !== distance) {
            const built = stackStops(reached.map((i) => deps.stackItem(projected[i], timeline.stops[i].key, resolution)), distance);
            // Pour la fiche des caches : chaque étape atteinte → étape qui
            // porte sa pile, et si elle en est la plus récente (seule à
            // garder sa fiche quand les étapes se recouvrent).
            const anchors = new Map();
            for (const { rep: r, members } of built) {
                const newest = reached[members[members.length - 1]];
                for (const m of members) anchors.set(reached[m], { anchor: reached[r], newest: reached[m] === newest });
            }
            playStacksMemo = { projected, fp, resKey, distance, stacks: built, anchors };
        }
        const stacks = playStacksMemo.stacks;
        // Piles hors écran : pastille, anneau et numéro ne sont pas peints
        // (marge = taille + décalage du numéro + anneau). Les comptes du
        // relevé restent ceux des étapes atteintes.
        const margin = extent ? (style.size + 48) * resolution : 0;
        const inExtent = extent
            ? ([x, y]) => x >= extent[0] - margin && x <= extent[2] + margin
                && y >= extent[1] - margin && y <= extent[3] + margin
            : () => true;
        let drawn = 0;
        let popping = 0;
        let dimmed = 0;
        let favorites = 0;
        let dnfMarks = 0;
        let pulsing = 0;
        let shaking = 0;
        const emphasis = style.emphasis;
        const motion = !reducedMotion();
        const piles = [];
        for (const { rep, members } of stacks) {
            const head = timeline.stops[reached[rep]];
            const newest = timeline.stops[reached[members[members.length - 1]]];
            const pile = members.length > 1;
            const phases = members.map((m) => playPhase(timeline.stops[reached[m]], currentQ, { day, past }));
            const currentIndex = phases.indexOf('current');
            const dim = phases.every((phase) => phase === 'past');
            const label = pile
                ? stackLabel(members.map((m) => labels.get(timeline.stops[reached[m]].key) || ''))
                : labels.get(head.key) || '';
            if (pile) piles.push(label);
            const scale = reducedMotion() ? 1 : stopPopScale(currentQ - newest.q);
            if (scale <= 0.01) continue;
            if (scale !== 1) popping++;
            if (dim) dimmed++;
            if (currentIndex >= 0) {
                const current = timeline.stops[reached[members[currentIndex]]];
                playStopsDrawn.current = current.key;
                if (style.play_current) playStopsDrawn.ring = current.key;
            }
            // Mise en avant (bloc `emphasis`) : catégories de la pile,
            // symboles, agrandissement ; pulsation et tremblement des effets
            // en cours de ses étapes.
            const kinds = pile ? PARCOURS_EMPHASIS_KINDS.filter((kind) => members.some(
                (m) => stopEmphasisKinds(timeline.stops[reached[m]]).includes(kind))) : stopEmphasisKinds(head);
            if (emphasis.favorite.mark && kinds.includes('favorite')) favorites++;
            if (emphasis.dnf.mark && kinds.includes('dnf')) dnfMarks++;
            const coords = projected[reached[rep]];
            if (!inExtent(coords)) continue;
            const grow = paints.emphasisGrowth(kinds);
            let effectScale = 1;
            let shiftX = 0;
            if (kinds.length && motion) {
                const radius = paints.emphasisBaseRadius(pile, grow);
                for (const m of members) {
                    const stop = timeline.stops[reached[m]];
                    for (const kind of stopEmphasisKinds(stop)) {
                        const fx = emphasisEffect(currentQ - stop.q, radius, emphasis[kind]);
                        if (!fx) continue;
                        effectScale = Math.max(effectScale, fx.scale);
                        shiftX += fx.shiftX;
                    }
                }
                if (effectScale !== 1) pulsing++;
                if (shiftX) shaking++;
            }
            const paint = paints.paintOfStop(head);
            point.setCoordinates(shiftX ? [coords[0] + shiftX * resolution, coords[1]] : coords);
            const transient = scale * effectScale;
            if (currentIndex >= 0 && style.play_current) {
                const current = timeline.stops[reached[members[currentIndex]]];
                const radius = themed ? paints.themePointRadius() + 2 : (pile ? style.size + 2 : style.size) * grow;
                drawCurrentRing(context, point, paint.fill, radius * transient, currentQ - current.q);
            }
            const styles = [
                ...paints.emphasisHaloStyles(kinds, pile),
                ...(themed ? [paints.themeNumberStyle(paint, label)]
                    : [...(pile ? [paints.pileShadowStyle(paint)] : []), paints.numberedStyleFor(paint, label, { pile })]),
                ...paints.emphasisMarkStyles(kinds, pile),
            ];
            for (const s of styles) {
                if (!s) continue;
                const grown = paints.grownStyle(s, grow);
                const shown = dim ? dimmedStyle(grown, DIM_PAST) : grown;
                context.setStyle(transient === 1 ? shown : scaledStyle(shown, transient));
                context.drawGeometry(point);
            }
            drawn += members.length;
        }
        const effects = motion ? drawEmphasisEffects(context, emphIdx, resolution) : { favorite: 0, dnf: 0 };
        playStopsDrawn = { ...playStopsDrawn, drawn, popping, piles, dimmed, favorites, dnfMarks, effects, pulsing, shaking };
    }

    // Effets à l'arrivée sur une étape mise en avant (emphasisEffect) dont
    // le dessin s'ajoute aux pastilles : envol et étincelles (symboles qui
    // s'éloignent), onde (cercles qui s'élargissent). Pulsation et
    // tremblement transforment la pastille elle-même (drawPlayStops).
    // Renvoie le nombre d'effets en cours par catégorie. `emphIdx` :
    // indexes atteints déjà filtrés par drawPlayStops. Styles mutés en place :
    // échelle, décalage et alpha bougent à chaque image, une allocation par
    // symbole serait sinon faite à chacune.
    const particleText = new ol.style.Text({
        text: EMPHASIS_SYMBOLS.heart,
        font: '16px system-ui, sans-serif',
        fill: new ol.style.Fill({ color: '#e03131' }),
        stroke: new ol.style.Stroke({ color: '#ffffff', width: 2 }),
    });
    const particleStyle = new ol.style.Style({ text: particleText });
    const particleFill = particleText.getFill();
    const particleStroke = particleText.getStroke();
    const waveStroke = new ol.style.Stroke({ color: '#e03131', width: 2 });
    const waveStyle = new ol.style.Style({ stroke: waveStroke });
    const waveGeom = new ol.geom.Circle([0, 0], 1);

    function drawEmphasisEffects(context, emphIdx, resolution) {
        const { timeline, currentQ, projected } = S();
        const emphasis = paints.stopStyle().emphasis;
        const point = scratchPoint;
        const counts = { favorite: 0, dnf: 0 };
        for (const i of emphIdx) {
            const stop = timeline.stops[i];
            const kinds = stopEmphasisKinds(stop);
            const radius = paints.emphasisBaseRadius(false, paints.emphasisGrowth(kinds));
            for (const kind of kinds) {
                const entry = emphasis[kind];
                const fx = emphasisEffect(currentQ - stop.q, radius, entry);
                if (!fx) continue;
                counts[kind]++;
                if (fx.rings.length) {
                    for (const ring of fx.rings) {
                        waveGeom.setCenterAndRadius(projected[i], ring.radius * resolution);
                        waveStroke.setColor(hexToRgba(entry.color, ring.alpha));
                        waveStroke.setWidth(ring.width);
                        context.setStyle(waveStyle);
                        context.drawGeometry(waveGeom);
                    }
                }
                if (!fx.particles.length) continue;
                point.setCoordinates(projected[i]);
                const sparkle = entry.effect === 'sparkle';
                particleText.setText(sparkle ? SPARKLE_GLYPH : (EMPHASIS_SYMBOLS[entry.symbol] || EMPHASIS_SYMBOLS.heart));
                for (const particle of fx.particles) {
                    particleText.setScale(particle.scale);
                    particleText.setOffsetX(particle.dx);
                    particleText.setOffsetY(particle.dy);
                    particleFill.setColor(hexToRgba(entry.color, particle.alpha));
                    particleStroke.setColor(`rgba(255, 255, 255, ${particle.alpha.toFixed(3)})`);
                    context.setStyle(particleStyle);
                    context.drawGeometry(point);
                }
            }
        }
        return counts;
    }

    // Anneau de l'étape en cours (currentRingRadius : pulse d'une seconde
    // d'écran), de la couleur de l'étape, sur un voile blanc léger.
    // Anneau de l'étape en cours : le rayon pulse à chaque image — le style
    // est mémorisé par palier de quart de pixel au lieu d'être reallocé.
    const ringStyles = new Map();

    function drawCurrentRing(context, point, color, radius, elapsedQ) {
        // Mouvement réduit : anneau fixe à mi-amplitude plutôt que pulsé.
        const elapsed = reducedMotion() ? CURRENT_RING_PERIOD / 4 : elapsedQ;
        const r = Math.round(currentRingRadius(radius, elapsed) * 4);
        const key = `${color}|${r}`;
        let style = ringStyles.get(key);
        if (!style) {
            style = new ol.style.Style({
                image: new ol.style.Circle({
                    radius: r / 4,
                    fill: new ol.style.Fill({ color: 'rgba(255, 255, 255, 0.35)' }),
                    stroke: new ol.style.Stroke({ color, width: 3 }),
                }),
            });
            ringStyles.set(key, style);
        }
        context.setStyle(style);
        context.drawGeometry(point);
    }

    const dimmedStyles = new WeakMap();

    function dimmedStyle(style, { opacity, scale }) {
        let variants = dimmedStyles.get(style);
        if (!variants) dimmedStyles.set(style, (variants = new Map()));
        const key = `${opacity}:${scale}`;
        if (!variants.has(key)) {
            const copy = style.clone();
            const image = copy.getImage();
            if (image) {
                image.setOpacity(opacity);
                image.setScale(scaleOf(image) * scale);
                const shift = image.getDisplacement();
                if (shift[0] || shift[1]) image.setDisplacement([shift[0] * scale, shift[1] * scale]);
            }
            const text = copy.getText();
            if (text) {
                text.setScale(scaleOf(text) * scale);
                text.setOffsetX(text.getOffsetX() * scale);
                text.setOffsetY(text.getOffsetY() * scale);
                const fill = text.getFill()?.getColor();
                if (typeof fill === 'string' && fill.startsWith('#')) text.setFill(new ol.style.Fill({ color: hexToRgba(fill, opacity) }));
            }
            variants.set(key, copy);
        }
        return variants.get(key);
    }

    // Aperçu de la suite : étapes comptées de la journée pas encore
    // atteintes, pâles, reliées depuis le géocacheur par un fil pointillé
    // dans l'ordre du parcours (la nuit : celles du lendemain).
    const previewGeom = new ol.geom.LineString([]);

    function drawPlayPreview(context, day, labels) {
        const { timeline, currentQ, projected } = S();
        const upcoming = [];
        // Quantas et journées croissants : les étapes à venir de la journée
        // forment un bloc contigu juste après la dernière atteinte (un lieu
        // posé dans la nuit peut porter la journée d'avant : on le saute).
        for (let i = reachedIndex(timeline, currentQ) + 1; i < timeline.stops.length; i++) {
            const stop = timeline.stops[i];
            if (stop.day > day) break;
            if (isCountedStop(stop) && stop.day === day) upcoming.push(i);
        }
        if (!upcoming.length) return;
        const head = frame().head;
        const coords = upcoming.map((i) => projected[i]);
        if (head) coords.unshift(ol.proj.fromLonLat([head.lon, head.lat]));
        const width = paints.stopStyle().trail_width;
        const previewColor = trailOptions(day, headTone()).solid;
        context.setStyle(paints.cachedStyle(`preview:line:${previewColor}`, () => new ol.style.Style({
            stroke: new ol.style.Stroke({
                color: hexToRgba(previewColor, 0.5),
                width: Math.max(1, width * 0.5),
                lineDash: [3, 5],
            }),
        })));
        if (coords.length > 1) {
            previewGeom.setCoordinates(coords);
            context.drawGeometry(previewGeom);
        }
        const point = scratchPoint;
        for (const i of upcoming) {
            const stop = timeline.stops[i];
            context.setStyle(dimmedStyle(paints.numberedStyleFor(paints.paintOfStop(stop), labels.get(stop.key) || ''), DIM_PREVIEW));
            point.setCoordinates(projected[i]);
            context.drawGeometry(point);
        }
        playStopsDrawn.preview = upcoming.length;
    }

    // Lieux et bases pendant la lecture, avec leur pastille de catégorie, par
    // dessus la nuit : un lieu apparaît à son arrivée, une base à sa première
    // journée (une seule fois, quelles que soient ses occurrences), les deux
    // en grossissant. Un lieu où se trouve le géocacheur est entouré, un lieu
    // quitté suit le réglage des étapes passées.
    let baseFirstMemo = { timeline: null, firstQ: new Map() };

    function baseFirstQ() {
        const { timeline } = S();
        if (baseFirstMemo.timeline !== timeline) {
            const firstQ = new Map();
            for (const stop of timeline?.stops || []) {
                if (stop.kind === KIND_BASE && !(firstQ.get(stop.placeId) <= stop.q)) firstQ.set(stop.placeId, stop.q);
            }
            baseFirstMemo = { timeline, firstQ };
        }
        return baseFirstMemo.firstQ;
    }

    function drawPlayPlaces(context) {
        const { timeline, currentQ, projected } = S();
        const style = paints.stopStyle();
        const past = style.render === deps.renderTheme ? 'normal' : style.play_past;
        const day = frame().day;
        const firstQ = baseFirstQ();
        const bases = new Set();
        const point = scratchPoint;
        let places = 0;
        // Seules les étapes arrivées dessinent un lieu ou une base (une base
        // n'apparaît qu'à sa première occurrence, dont le quanta est atteint
        // aussi) : le balayage s'arrête à la dernière atteinte.
        const last = reachedIndex(timeline, currentQ);
        for (let i = 0; i <= last; i++) {
            const stop = timeline.stops[i];
            if (stop.kind !== KIND_BASE && stop.kind !== KIND_PLACE) continue;
            const base = stop.kind === KIND_BASE;
            if (base && bases.has(stop.placeId)) continue;
            const from = base ? (firstQ.get(stop.placeId) ?? stop.q) : stop.q;
            if (from > currentQ) continue;
            if (base) bases.add(stop.placeId);
            const scale = reducedMotion() ? 1 : stopPopScale(currentQ - from);
            if (scale <= 0.01) continue;
            point.setCoordinates(projected[i]);
            const phase = base ? 'normal' : playPhase(stop, currentQ, { day, past });
            if (phase === 'current') {
                playStopsDrawn.current = stop.key;
                if (style.play_current) {
                    playStopsDrawn.ring = stop.key;
                    drawCurrentRing(context, point, paints.kindColor(stop.kind), style.size * scale, currentQ - stop.q);
                }
            }
            const s = paints.placeStyle(stop.kind, paints.stopIconClass(stop.category, stop.icon));
            const shown = phase === 'past' ? dimmedStyle(s, DIM_PAST) : s;
            context.setStyle(scale === 1 ? shown : scaledStyle(shown, scale));
            context.drawGeometry(point);
            places++;
        }
        playStopsDrawn.places = places;
    }

    // Échelle portée par une image ou un texte (pastille agrandie : déjà
    // différente de 1) ; nombre, ou paire [x, y] dont on garde x.
    function scaleOf(item) {
        const value = item.getScale?.();
        const number = Array.isArray(value) ? value[0] : value;
        return Number.isFinite(number) && number > 0 ? number : 1;
    }

    // Copie d'un style à l'échelle `scale`, décalages compris (numéro posé à
    // côté d'un point du thème).
    function scaledStyle(style, scale) {
        const copy = style.clone();
        const image = copy.getImage();
        if (image) {
            image.setScale(scaleOf(image) * scale);
            const shift = image.getDisplacement();
            if (shift[0] || shift[1]) image.setDisplacement([shift[0] * scale, shift[1] * scale]);
        }
        const text = copy.getText();
        if (text) {
            text.setScale(scaleOf(text) * scale);
            text.setOffsetX(text.getOffsetX() * scale);
            text.setOffsetY(text.getOffsetY() * scale);
        }
        return copy;
    }

    function headGlyph(mode) {
        const className = HEAD_ICON_CLASSES[mode];
        return className ? deps.tablerGlyph(className) : null;
    }

    function drawHeadPictogram(ctx, x, y, ratio, color, glyph) {
        const radius = 14 * ratio;
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
        ctx.shadowBlur = 6 * ratio;
        ctx.shadowOffsetY = 1.5 * ratio;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.lineWidth = 2.5 * ratio;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.font = `${Math.round(17 * ratio)}px "tabler-icons"`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#ffffff';
        ctx.fillText(glyph, x, y + 0.5 * ratio);
        ctx.restore();
    }

    // --- Fiche des caches (points.parcours_info, parcours_info.mjs) ----------
    //
    // À côté des étapes : l'étape en cours le temps de sa visite (au moins
    // `duration` s d'écran) ou toutes les étapes atteintes, placées sans se
    // recouvrir (l'étape en cours toujours, puis de la plus récente à la plus
    // ancienne) ; dans une pile, seule la plus récente garde sa fiche.
    // Ailleurs : cartouche fixe de l'étape en cours, un peu plus grand.
    // Fondu d'entrée et de sortie (et léger glissement du cartouche), sans
    // mouvement en lecture réduite. `drawNearLabels` sert aussi au plan, au
    // repos.
    const INFO_FADE_S = 0.3;
    const INFO_FIXED_SCALE = 1.3;
    const INFO_MAX_NEAR = 80;
    const INFO_SPRITE_CACHE_MAX = INFO_MAX_NEAR * 2;
    let infoDrawn = emptyInfoDrawn();
    let infoLayoutMemo = { info: null, ratio: 0, family: '', glyph: null, layouts: new Map(), sprites: new Map() };
    // Marge autour de la fiche dans sa bitmap : l'ombre portée des designs
    // fiche et étiquette (flou 8 + décalage 2, à la densité près) déborde.
    const INFO_SPRITE_MARGIN = 12;
    // Placement stable et fondus, d'une image à l'autre : côté retenu par
    // étape (infoSideMemory), opacités en transition (infoVisibility) et
    // dernière place dessinée des fiches en train de disparaître.
    const infoSideMemory = new Map();
    const infoVisibility = createInfoVisibility();
    let infoLastDrawn = new Map();

    // Temps des fondus, en secondes : celui de la chronologie en lecture, en
    // pause et en enregistrement (déterministe pour la vidéo image par
    // image, qui avance la position image par image), l'horloge réelle au
    // repos.
    function infoTimeSeconds() {
        const { clock, currentQ, msPerDay } = S();
        const state = deps.previewState?.();
        if (clock?.running || state === 'paused' || state === 'recording') {
            return (Number(currentQ) || 0) * (Number(msPerDay) > 0 ? Number(msPerDay) : 100) / 1000;
        }
        return performance.now() / 1000;
    }

    function emptyInfoDrawn() {
        return { current: null, near: [], rects: {}, hidden: 0, fixed: null, alpha: 0, size: null };
    }

    // Mesure mémorisée par étape et échelle, refaite au changement de
    // contenu, de réglages (objet remplacé), de densité de pixels, de police
    // ou quand le glyphe de l'icône arrive (police d'icônes chargée).
    function invalidateInfoMemo() {
        infoLayoutMemo = { info: null, ratio: 0, family: '', glyph: null, layouts: new Map(), sprites: new Map() };
    }

    // fonts.ready ne se résout qu'une fois ; loadingdone couvre une webfont
    // appliquée plus tard (font-display: swap). L'invalidation seule ne
    // suffit pas : il faut aussi repeindre, d'où le render.
    if (typeof document !== 'undefined') {
        const invalidate = () => { invalidateInfoMemo(); deps.getMap()?.render(); };
        try { document.fonts?.ready?.then(invalidate); } catch (_) { /* police indisponible */ }
        try { document.fonts?.addEventListener?.('loadingdone', invalidate); } catch (_) { /* idem */ }
    }

    function ensureInfoMemo(info, ratio) {
        const family = infoFontFamily(info.font, pageFontFamily());
        const glyph = deps.tablerGlyph('ti-user');
        const memo = infoLayoutMemo;
        if (memo.info !== info || memo.ratio !== ratio || memo.family !== family || memo.glyph !== glyph) {
            infoLayoutMemo = { info, ratio, family, glyph, layouts: new Map(), sprites: new Map() };
        }
        return infoLayoutMemo;
    }

    function infoLayoutOf(ctx, stop, info, ratio, scale = 1) {
        const { family, glyph } = ensureInfoMemo(info, ratio);
        const key = `${stop.key}|${scale}`;
        const layouts = infoLayoutMemo.layouts;
        const stopWeather = info.weather ? deps.weather.stopWeather(stop.key) : null;
        // La fiche est un affichage : sa température est convertie ici, sans
        // toucher à l'objet météo en °C. Le JSON du contenu sert de clé de
        // mémoïsation : la valeur convertie y invalide donc le layout au
        // changement d'unité.
        const displayWeather = stopWeather
            ? { ...stopWeather, temp: toDisplayUnit(stopWeather.temp, temperatureUnit()) }
            : null;
        const content = infoContent(stop, info, displayWeather);
        const contentKey = JSON.stringify(content);
        const entry = layouts.get(key);
        if (!entry || entry.contentKey !== contentKey) {
            layouts.set(key, {
                contentKey,
                layout: infoLayout(ctx, content, {
                    design: info.design,
                    twoLines: info.two_lines,
                    family,
                    size: info.size * ratio * scale,
                    locale: document.documentElement.lang || undefined,
                    glyphs: { user: glyph },
                    strings: { by: ownerText, corrected: t('coords corrigées'), dnf: t('DNF') },
                }),
            });
            infoLayoutMemo.sprites.delete(key);
        }
        return layouts.get(key).layout;
    }

    // Cartouches HTML posés sur la carte (titre, ligne d'infos, légende —
    // peints aussi dans la vidéo) en px du canevas : la fiche les évite.
    // Relus au plus toutes les 250 ms (getBoundingClientRect force la mise
    // en page).
    const OVERLAY_IDS = ['titleFrame', 'infosFrame', 'mapLegend'];
    let overlayMemo = { at: -Infinity, width: 0, rects: [] };

    function overlayRects(canvasWidth) {
        const now = performance.now();
        if (!deps.isRecording?.() && now - overlayMemo.at < 250 && overlayMemo.width === canvasWidth) return overlayMemo.rects;
        const mapEl = deps.getMap()?.getTargetElement?.();
        const base = mapEl?.getBoundingClientRect();
        const rects = [];
        if (base && base.width > 0) {
            const scale = canvasWidth / base.width;
            for (const id of OVERLAY_IDS) {
                const el = document.getElementById(id);
                if (!el || el.style.display === 'none') continue;
                const r = el.getBoundingClientRect();
                if (!(r.width > 0 && r.height > 0)) continue;
                rects.push({
                    x: (r.left - base.left) * scale, y: (r.top - base.top) * scale,
                    w: r.width * scale, h: r.height * scale,
                });
            }
        }
        overlayMemo = { at: now, width: canvasWidth, rects };
        return rects;
    }

    // Panneaux Stats et images, en px du canevas : leur mise en page est déjà
    // calculée (aucune lecture du DOM), relue à chaque image. Même repère que
    // la carte, qui remplit leur conteneur.
    function panelRects(canvasWidth) {
        const { container, rects } = deps.getPanelRects?.() || {};
        if (!(container?.width > 0)) return [];
        const scale = canvasWidth / container.width;
        return rects.map((r) => ({ x: r.x * scale, y: r.y * scale, w: r.width * scale, h: r.height * scale }));
    }

    // Ce que les fiches, le cartouche fixe et la pastille météo contournent :
    // tout ce qui est peint par-dessus la carte.
    const fixedObstacles = (canvasWidth) => [...overlayRects(canvasWidth), ...panelRects(canvasWidth)];

    function infoSpriteOf(ctx, stop, info, layout, ratio, scale = 1) {
        if (typeof document === 'undefined' || !layout) return null;
        const sprites = ensureInfoMemo(info, ratio).sprites;
        const key = `${stop.key}|${scale}`;
        let sprite = sprites.get(key);
        const options = infoDrawOptions(info, stop, ratio);
        if (!sprite || sprite.layout !== layout || sprite.accent !== options.accent) {
            const margin = Math.ceil(INFO_SPRITE_MARGIN * ratio);
            const canvas = document.createElement('canvas');
            canvas.width = Math.ceil(layout.w) + 2 * margin;
            canvas.height = Math.ceil(layout.h) + 2 * margin;
            const sctx = canvas.getContext('2d');
            if (!sctx) return null;
            drawInfo(sctx, layout, margin, margin, { ...options, alpha: 1 });
            sprite = { canvas, margin, layout, accent: options.accent };
        }
        sprites.delete(key);
        sprites.set(key, sprite);
        while (sprites.size > INFO_SPRITE_CACHE_MAX) sprites.delete(sprites.keys().next().value);
        return sprite;
    }

    // Fiche copiée depuis sa bitmap (ou dessinée directement si la bitmap
    // n'a pu être préparée), trait de rappel dessous comme dans drawInfo.
    function drawInfoCached(ctx, stop, info, layout, x, y, ratio, opts = {}) {
        const sprite = infoSpriteOf(ctx, stop, info, layout, ratio, opts.scale || 1);
        if (!sprite) {
            drawInfo(ctx, layout, x, y, { ...infoDrawOptions(info, stop, ratio), ...opts });
            return;
        }
        const accent = infoDrawOptions(info, stop, ratio).accent;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, opts.alpha ?? 1));
        if (opts.leader) drawInfoLeader(ctx, layout, x, y, opts.leader, accent, ratio);
        ctx.drawImage(sprite.canvas, Math.round(x - sprite.margin), Math.round(y - sprite.margin));
        ctx.restore();
    }

    function ownerText(owner) {
        return t('par ${owner}', { owner });
    }

    function infoDrawOptions(info, stop, ratio) {
        return {
            textColor: info.text_color,
            backgroundColor: info.background_color,
            backgroundOpacity: info.background_opacity,
            accent: info.accent === 'fixed' ? info.accent_color : paints.paintOfStop(stop).fill,
            ratio,
        };
    }

    function infoTiming(info) {
        const { msPerDay } = S();
        return {
            holdQ: secondsToQuanta(info.duration, msPerDay),
            fadeQ: reducedMotion() ? 0 : secondsToQuanta(INFO_FADE_S, msPerDay),
            places: info.places,
        };
    }

    // Fiches à côté des étapes : `entries` [{ stop, coords (carte), alpha,
    // force }] par priorité décroissante. `hard` : ce qu'elles évitent en
    // plus des cartouches, panneaux et images. Renvoie { near (clés dessinées,
    // même ordre), rects (leur place, par clé), hidden (faute de place) }.
    function drawNearLabels(event, entries, info, soft = [], hard = []) {
        const ctx = event.context;
        const ratio = event.frameState.pixelRatio || 1;
        const toPixel = pixelMapper(event);
        const width = ctx.canvas.width;
        const height = ctx.canvas.height;
        const style = paints.stopStyle();
        const radius = (style.render === deps.renderTheme ? paints.themePointRadius() + 2 : style.size) * ratio;
        const items = [];
        const kept = [];
        let capped = 0;
        const obstacles = [...fixedObstacles(width), ...hard];
        for (const entry of entries) {
            const px = toPixel(entry.coords);
            if (!px) continue;
            const [x, y] = px;
            if (x < -radius || y < -radius || x > width + radius || y > height + radius) continue;
            obstacles.push({ x: x - radius, y: y - radius, w: 2 * radius, h: 2 * radius });
            if (items.length >= INFO_MAX_NEAR) {
                capped++;
                continue;
            }
            const layout = infoLayoutOf(ctx, entry.stop, info, ratio);
            if (!layout) continue;
            // `ring` : l'étape en cours porte l'anneau et le géocacheur — la
            // fiche et son trait de rappel partent au-delà.
            const reach = entry.ring ? Math.max(radius, entry.ring * ratio) : radius;
            items.push({ key: entry.stop.key, x, y, w: layout.w, h: layout.h, gap: reach + 8 * ratio, force: !!entry.force });
            kept.push({ entry, layout, x, y, reach });
        }
        const rects = placeInfoLabels(items, { width, height, margin: 4 * ratio, obstacles, soft, memory: infoSideMemory });
        // Fondus d'apparition/disparition : une fiche qui perd ou regagne sa
        // place d'une image à l'autre (caméra en mouvement) ne saute pas.
        const presentKeys = [];
        for (let i = 0; i < kept.length; i++) if (rects[i]) presentKeys.push(kept[i].entry.stop.key);
        const visibility = infoVisibility.step(infoTimeSeconds(), presentKeys, reducedMotion() ? 0 : INFO_FADE_S);
        const near = [];
        const nearRects = {};
        let hidden = 0;
        const drawn = new Map();
        // Fiches en train de disparaître, sous les autres, à leur dernière
        // place et sans trait de rappel — l'opacité repart de celle qu'avait
        // la fiche (une fiche temporaire en fin de fenêtre, déjà éteinte,
        // ne ressurgit pas).
        for (const [key, fade] of visibility) {
            if (presentKeys.includes(key)) continue;
            const last = infoLastDrawn.get(key);
            if (!last) continue;
            const alpha = fade * last.alpha;
            if (alpha <= 0) continue;
            drawInfoCached(ctx, last.stop, info, last.layout, last.rect.x, last.rect.y, ratio, { alpha });
        }
        // Du moins prioritaire au plus prioritaire : l'étape en cours dessus.
        for (let i = kept.length - 1; i >= 0; i--) {
            const rect = rects[i];
            if (!rect) {
                hidden++;
                continue;
            }
            const { entry, layout, x, y, reach } = kept[i];
            const alpha = entry.alpha * (visibility.get(entry.stop.key) ?? 1);
            if (alpha > 0) {
                drawInfoCached(ctx, entry.stop, info, layout, rect.x, rect.y, ratio, {
                    alpha,
                    leader: { fromX: x, fromY: y, radius: reach },
                });
                drawn.set(entry.stop.key, { rect, layout, stop: entry.stop, alpha: entry.alpha });
            }
            near.unshift(entry.stop.key);
            nearRects[entry.stop.key] = [rect.x, rect.y, rect.w, rect.h].map(Math.round);
        }
        // Les fiches encore visibles gardent leur dernière place connue pour
        // finir leur fondu ; les autres sont oubliées.
        const lastDrawn = new Map(drawn);
        for (const key of visibility.keys()) {
            if (!lastDrawn.has(key) && infoLastDrawn.has(key)) lastDrawn.set(key, infoLastDrawn.get(key));
        }
        infoLastDrawn = lastDrawn;
        // Au repos, rien ne repeint de lui-même : tant qu'un fondu n'est pas
        // fini, demande une autre image (en lecture le moteur le fait déjà ;
        // en pause ou en enregistrement le temps — et les fondus — sont
        // figés ou déjà repeints image par image).
        if (infoVisibility.moving() && !S().clock?.running
            && deps.previewState?.() !== 'paused' && deps.previewState?.() !== 'recording') {
            requestAnimationFrame(() => deps.getMap()?.render());
        }
        // Au-delà du plafond de fiches simultanées, les entrées ne sont même
        // pas mesurées : elles sont comptées comme masquées, sinon le retour
        // utilisateur sous-estimerait les fiches absentes.
        const totalHidden = hidden + capped;
        deps.onInfoHidden?.(totalHidden);
        return { near, rects: nearRects, hidden: totalHidden };
    }

    // `soft` : rectangles des miniatures des photos (évitées, jamais
    // bloquantes — la fiche passe par-dessus faute de mieux).
    function drawInfoNear(event, soft = []) {
        const info = paints.infoSettings();
        infoDrawn = emptyInfoDrawn();
        const { timeline, currentQ, projected } = S();
        if (!infoEnabled(info) || !timeline) return;
        const timing = infoTiming(info);
        const cur = currentInfo(timeline, currentQ, timing);
        infoDrawn.current = cur ? timeline.stops[cur.index].key : null;
        if (info.near === 'none') return;
        // Piles d'étapes : celles du dessin 2D ; en vue 3D (perspective, pas de
        // piles), chaque fiche à son étape.
        const anchors = deps.project3d?.() ? new Map() : playStacksMemo.anchors;
        const anchorOf = (i) => projected[anchors.get(i)?.anchor ?? i];
        const entries = [];
        // Anneau pulsé (rayon + 12 au plus) et géocacheur (~14 px) sur l'étape.
        const ring = paints.stopStyle().size + 13;
        if (cur) entries.push({ stop: timeline.stops[cur.index], coords: anchorOf(cur.index), alpha: cur.alpha, force: true, ring });
        if (info.near === 'all') {
            for (let i = reachedIndex(timeline, currentQ); i >= 0; i--) {
                const stop = timeline.stops[i];
                if ((!isCountedStop(stop) && !info.places) || (cur && i === cur.index)) continue;
                if (anchors.get(i)?.newest === false) continue;
                const forced = stop.infoCard === 'force';
                if (!forced && !infoFilterPass(stop, info)) continue;
                const alpha = timing.fadeQ > 0 ? Math.min(1, Math.max(0, (currentQ - stop.q) / timing.fadeQ)) : 1;
                entries.push({ stop, coords: anchorOf(i), alpha, force: forced });
            }
            // Les fiches forcées sont posées en priorité, juste après l'étape
            // en cours : les ordinaires s'effacent autour d'elles.
            entries.sort((a, b) => (b.force === true) - (a.force === true));
        }
        const hard = [];
        if (weatherBadge) hard.push(weatherBadge.rect);
        if (temperatureLegend) hard.push(temperatureLegend.rect);
        const out = drawNearLabels(event, entries, info, soft, hard);
        infoDrawn.near = out.near;
        infoDrawn.rects = out.rects;
        infoDrawn.hidden = out.hidden;
    }

    // Place du cartouche fixe pour une fiche donnée : agrandi de
    // INFO_FIXED_SCALE tant qu'il tient, à l'écart des cartouches HTML, des
    // images, des panneaux Stats, de la pastille météo et de la légende des
    // températures, borné dans l'image.
    // Lecture et aperçu du sous-onglet partagent ce calcul.
    function fixedInfoPlacement(ctx, stop, info, ratio) {
        const margin = 24 * ratio;
        // Trop large pour l'image (long nom, grande taille, vidéo
        // verticale) : l'agrandissement est réduit pour tenir en largeur.
        const base = infoLayoutOf(ctx, stop, info, ratio, 1);
        if (!base) return null;
        const scale = fixedInfoScale(ctx.canvas.width - 2 * margin, base.w, INFO_FIXED_SCALE);
        const layout = scale === 1 ? base : infoLayoutOf(ctx, stop, info, ratio, scale);
        if (!layout) return null;
        const avoid = fixedObstacles(ctx.canvas.width);
        if (weatherBadge) avoid.push(weatherBadge.rect);
        if (temperatureLegend) avoid.push(temperatureLegend.rect);
        const pos = clearFixedPosition(info.fixed, layout.w, layout.h, ctx.canvas.width, ctx.canvas.height, { margin, avoid });
        return pos ? { layout, pos, scale } : null;
    }

    // --- Pastille météo (parcours_weather.mjs) -------------------------------
    //
    // Icône et température au coin choisi, à l'écart du titre, des lignes
    // d'infos, des images et des panneaux Stats, peints par-dessus elle.
    // Placée avant le cartouche fixe, qui l'évite : elle est toujours là, lui
    // va et vient — l'inverse la ferait sauter. Effacée sous les cartons
    // d'ouverture et de fin, sur la vue d'ensemble.
    let weatherBadge = null;
    // Légende du trait aux couleurs des températures, en bas à gauche. Elle
    // suit la même transparence que la pastille sous les cartons d'ensemble.
    let temperatureLegend = null;
    // « Au moins un trajet a une température » : déduit une fois par météo /
    // chronologie des températures déjà mémoïsées par parcours_weather_ui.
    let temperatureLegendLegsMemo = { timeline: null, revision: -1, has: false };

    // Opacité du carton d'ouverture ou de fin, 0 hors d'eux : sur la vue
    // d'ensemble, le temps d'une étape ne veut rien dire.
    function overviewCardAlpha() {
        const { timeline, currentQ, playback, msPerDay } = S();
        if (!playback.day_cards) return 0;
        const timing = sceneTimingOptions(msPerDay);
        return Math.max(openCardAt(timeline, currentQ, timing)?.alpha || 0, endCardAt(timeline, currentQ, timing)?.alpha || 0);
    }

    function hasTemperatureLeg() {
        const { timeline } = S();
        const revision = deps.weather.revision();
        if (temperatureLegendLegsMemo.timeline !== timeline || temperatureLegendLegsMemo.revision !== revision) {
            temperatureLegendLegsMemo = {
                timeline, revision,
                has: (timeline?.legs || []).some((_, index) => Number.isFinite(deps.weather.legTemp(index))),
            };
        }
        return temperatureLegendLegsMemo.has;
    }

    function prepareTemperatureLegend(ctx, ratio) {
        temperatureLegend = null;
        const style = paints.stopStyle();
        if (style.trail_color_by !== 'temperature' || !style.temperature_legend || !hasTemperatureLeg()) return;
        const card = overviewCardAlpha();
        if (card >= 1) return;
        const look = cardAppearance(paints.cardsSettings(), paints.infoSettings());
        const temp = deps.weather.tempAt(S().currentQ);
        const layout = temperatureLegendLayout(ctx, look, {
            ratio, pageFamily: pageFontFamily(), title: t('Température'), temp,
            unit: temperatureUnit(),
        });
        if (!layout) return;
        const avoid = fixedObstacles(ctx.canvas.width);
        if (weatherBadge) avoid.push(weatherBadge.rect);
        const pos = clearFixedPosition('bottom_left', layout.w, layout.h, ctx.canvas.width, ctx.canvas.height,
            { margin: 24 * ratio, avoid });
        if (!pos) return;
        temperatureLegend = {
            look, layout, alpha: 1 - card, temp, text: layout.tempText,
            rect: { x: pos.x, y: pos.y, w: layout.w, h: layout.h },
        };
    }

    function paintTemperatureLegend(ctx) {
        if (!temperatureLegend) return;
        const { layout, look, rect, temp, alpha } = temperatureLegend;
        drawTemperatureLegend(ctx, layout, look, rect.x, rect.y, { temp, alpha });
    }

    // --- Ambiance météo (parcours_ambience.mjs) --------------------------------
    //
    // Lumière, voiles et brume sous le géocacheur ; pluie, neige et éclairs
    // par-dessus lui, sous les photos, fiches et cartons. Fonction du temps de
    // la vidéo seulement : figée en pause, identique en image par image.
    let ambienceDrawn = null;        // relevé e2e de la dernière image
    const puff = createPuffs((width, height) => Object.assign(document.createElement('canvas'), { width, height }));

    function prepareAmbience(ctx, ratio) {
        ambienceDrawn = null;
        const scene = deps.weather.scene(S().currentQ);
        const visible = scene ? 1 - overviewCardAlpha() : 0;
        if (!(visible > 0)) return null;
        const layers = scene.layers.map((layer) => ({ ...layer, weight: layer.weight * visible }));
        const light = scene.light
            ? { ...scene.light, dark: scene.light.dark * visible, warm: scene.light.warm * visible } : null;
        const still = reducedMotion();
        ambienceDrawn = {
            layers: layers.map(({ sky, weight, wind }) => ({ sky, weight: +weight.toFixed(3), wind: +wind.toFixed(1) })),
            light: light && { dark: +light.dark.toFixed(3), warm: +light.warm.toFixed(3), east: light.east },
            still, items: 0, flash: 0,
        };
        return {
            layers, light,
            options: { ratio, strength: scene.strength, time: still ? 0 : infoTimeSeconds(), still, puff },
        };
    }

    // Parapluie du géocacheur, par-dessus la pluie ; `radius` : celui du
    // pictogramme ou du point.
    let umbrellaDrawn = 0;           // relevé e2e : ouverture à la dernière image
    function drawHeadUmbrella(ctx, headPx, ratio, radius) {
        umbrellaDrawn = 0;
        const umbrella = headPx ? deps.weather.umbrella(S().currentQ, { still: reducedMotion() }) : null;
        if (!umbrella) return;
        umbrellaDrawn = umbrella.open * (1 - overviewCardAlpha());
        drawUmbrella(ctx, headPx[0], headPx[1], { ratio, radius, open: umbrellaDrawn, wind: umbrella.wind });
    }

    function prepareWeatherBadge(ctx, ratio) {
        weatherBadge = null;
        const rawBadge = deps.weather.badge(S().currentQ, { still: reducedMotion() });
        if (!rawBadge) return;
        // L'objet gardé ici ne sert qu'au dessin de la pastille (et à son
        // relevé e2e) : sa température est donc celle affichée, convertie.
        const badge = { ...rawBadge, temp: toDisplayUnit(rawBadge.temp, temperatureUnit()) };
        const card = overviewCardAlpha();
        if (card >= 1) return;
        const look = cardAppearance(paints.cardsSettings(), paints.infoSettings());
        const layout = badgeLayout(ctx, badge, look, { ratio, pageFamily: pageFontFamily() });
        const pos = clearFixedPosition(deps.weather.corner(), layout.w, layout.h, ctx.canvas.width, ctx.canvas.height,
            { margin: 24 * ratio, avoid: fixedObstacles(ctx.canvas.width) });
        if (!pos) return;
        weatherBadge = { badge, look, layout, alpha: 1 - card, rect: { x: pos.x, y: pos.y, w: layout.w, h: layout.h } };
    }

    function paintWeatherBadge(ctx) {
        if (!weatherBadge) return;
        const { badge, layout, look, rect, alpha } = weatherBadge;
        drawWeatherBadge(ctx, badge, layout, look, rect.x, rect.y, alpha);
    }

    function drawInfoFixed(ctx, ratio) {
        const info = paints.infoSettings();
        const { timeline, currentQ } = S();
        if (!infoEnabled(info) || info.fixed === 'none' || !timeline) return;
        const cur = currentInfo(timeline, currentQ, infoTiming(info));
        if (!cur) return;
        const stop = timeline.stops[cur.index];
        const placement = fixedInfoPlacement(ctx, stop, info, ratio);
        if (!placement) return;
        const { layout, pos, scale } = placement;
        const slide = reducedMotion() ? 0 : (1 - cur.alpha) * 12 * ratio * (info.fixed.startsWith('top') ? -1 : 1);
        drawInfoCached(ctx, stop, info, layout, pos.x, pos.y + slide, ratio, { alpha: cur.alpha, scale });
        infoDrawn.fixed = stop.key;
        infoDrawn.alpha = +cur.alpha.toFixed(3);
        infoDrawn.size = [Math.round(layout.w), Math.round(layout.h)];
    }

    // Cartouche d'exemple du sous-onglet Style › Fiches, au repos : la vraie
    // fiche d'une étape, nette, à la place et à l'échelle de la lecture. La
    // couche du plan appelle ce dessin dans son postrender ; il ne change
    // pas `infoDrawn`, qui reste le relevé de la lecture.
    function drawInfoFixedPreview(event, stop, info) {
        if (!stop || !infoEnabled(info) || info.fixed === 'none') return null;
        const ctx = event.context;
        const ratio = event.frameState.pixelRatio || 1;
        const placement = fixedInfoPlacement(ctx, stop, info, ratio);
        if (!placement) return null;
        const { layout, pos, scale } = placement;
        drawInfoCached(ctx, stop, info, layout, pos.x, pos.y, ratio, { alpha: 1, scale });
        return {
            key: stop.key,
            alpha: 1,
            size: [Math.round(layout.w), Math.round(layout.h)],
            position: [Math.round(pos.x), Math.round(pos.y)],
            scale: +scale.toFixed(3),
        };
    }

    let pageFont = null;
    function pageFontFamily() {
        if (!pageFont) pageFont = getComputedStyle(document.body).fontFamily || 'sans-serif';
        return pageFont;
    }

    // Les textes des cartons suivent le contenu coché du bloc du thème
    // `points.parcours_cards` (cardLines de parcours_cards.mjs) : lignes
    // décochées retirées, les suivantes remontent. → { lines, title,
    // subtitle, detail }.

    // Carton « Jour 2 · dimanche 13 juillet 2025 » d'un parcours de plusieurs
    // journées. Ellipse : « n jours plus tard » devant la date quand des
    // journées calendaires ont été sautées ; bilan en troisième ligne.
    function dayCardText(dayIndex) {
        const { timeline } = S();
        const day = timeline?.days?.[dayIndex];
        if (!day) return null;
        const stats = dayStats(timeline, dayIndex);
        return cardLines('day', paints.cardsSettings(), {
            title: t('Jour ${n}', { n: day.dayNumber }),
            date: formatDay(day.date),
            gap: stats && stats.gapDays > 1 ? t('${n} jours plus tard', { n: stats.gapDays }) : null,
            weather: deps.weather.dayText(dayIndex),
            sun: deps.weather.daySunText(dayIndex) || null,
            steps: stats?.counted ? stopsCountText(stats.counted) : null,
            km: stats?.km >= 0.05 ? formatKm(stats.km) : null,
        });
    }

    // Nom du parcours, ses dates (« 13 juil. 2025 → 20 juil. 2025 ») et son
    // bilan : matière commune de l'ouverture et de la fin.
    function parcoursCardParts(fallbackTitle) {
        const { listing, selectedId, timeline } = S();
        const item = listing.find((p) => p.id === selectedId);
        const days = timeline?.days || [];
        const counted = timeline?.stops?.filter(isCountedStop).length || 0;
        return {
            title: item?.name || fallbackTitle,
            date: days.length ? formatRange(days[0].date, days[days.length - 1].date) : null,
            steps: stopsCountText(counted),
            km: formatKm(timeline?.totalKm || 0),
            days: days.length > 1 ? t('${n} journées', { n: days.length }) : null,
            // Un seul jour : pas de carton de journée, l'ouverture la porte.
            weather: days.length === 1 ? deps.weather.dayText(0) : null,
        };
    }

    // Carton d'ouverture, sur la vue d'ensemble en début de lecture — le
    // miroir du carton final.
    function openCardText() {
        return cardLines('open', paints.cardsSettings(), parcoursCardParts(t('Le parcours')));
    }

    // Carton final de synthèse : nom du parcours, bilan météo du voyage
    // quand il y a plusieurs journées (celle d'un parcours d'un jour est
    // déjà portée par l'ouverture), puis « 5 étapes · 7,9 km » et les
    // journées (dates si cochées).
    function endCardText() {
        const days = S().timeline?.days || [];
        return cardLines('end', paints.cardsSettings(), {
            ...parcoursCardParts(t('Fin du parcours')),
            weather: days.length > 1 ? deps.weather.tripText() || null : null,
        });
    }

    // Photos favorites des cartons (`cardPhotos` de parcours_photo_layout.mjs),
    // recalculées quand la chronologie ou les photos changent.
    let cardMemo = { timeline: null, photos: null, value: null };
    let cardPhotosDrawn = [];     // ids peints sur les cartons à la dernière image (relevé e2e)

    function currentCardPhotos() {
        const { timeline, inputs } = S();
        if (!cardMemo.value || cardMemo.timeline !== timeline || cardMemo.photos !== inputs?.photos) {
            cardMemo = { timeline, photos: inputs?.photos, value: pickCardPhotos(timeline, favoritePhotoIds(inputs?.photos)) };
        }
        return cardMemo.value;
    }

    // Ids des photos des cartons — seulement quand les cartons sont montrés,
    // et pour les cartons dont les photos sont cochées (points.parcours_cards).
    function cardPhotoIds() {
        if (!S().playback?.day_cards) return [];
        const cards = paints.cardsSettings();
        const c = currentCardPhotos();
        const ids = [
            ...(cardShowsPhotos('open', cards) ? [c.open] : []),
            ...(cardShowsPhotos('day', cards) ? c.days : []),
            ...(cardShowsPhotos('end', cards) ? c.end : []),
        ];
        return [...new Set(ids.filter((id) => id != null))];
    }

    // Image prête d'une photo : la pleine taille, sinon la vignette.
    function readyPhotoImage(id) {
        const full = photoImages.get(id);
        if (imageReady(full)) return full;
        const thumb = photoThumbs.get(id);
        return imageReady(thumb) ? thumb : null;
    }

    // Photos d'un carton, au-dessus du texte : une photo à son cadrage, ou une
    // rangée de vignettes carrées (mosaïque de fin), en carte postale. Une
    // photo encore en chargement n'est pas dessinée. → { tiles, width,
    // height, gap } en px du canevas.
    function cardPhotoTiles(ctx, ratio, ids, mosaic) {
        const W = ctx.canvas.width;
        const H = ctx.canvas.height;
        // Entre deux vignettes : leurs deux marges blanches (6 px) et un jour.
        const gap = 22 * ratio;
        const tiles = [];
        for (const id of ids) {
            const photo = photoById(id);
            const img = photo ? readyPhotoImage(id) : null;
            if (!img) continue;
            const natural = { width: img.naturalWidth, height: img.naturalHeight };
            const rect = photoCropRect(natural, mosaic ? { ...photo, aspect: '1:1' } : photo);
            tiles.push({ id, img, rect, aspect: rect.width / rect.height });
        }
        if (!tiles.length) return { tiles, width: 0, height: 0 };
        if (mosaic) {
            const side = Math.min(H * 0.2, (W * 0.86 - gap * (tiles.length - 1)) / tiles.length);
            for (const tile of tiles) {
                tile.w = side;
                tile.h = side;
            }
        } else {
            const tile = tiles[0];
            tiles.length = 1;
            tile.h = Math.min(H * 0.32, (W * 0.5) / tile.aspect);
            tile.w = tile.h * tile.aspect;
        }
        const width = tiles.reduce((sum, tile) => sum + tile.w, 0) + gap * (tiles.length - 1);
        const height = Math.max(...tiles.map((tile) => tile.h));
        return { tiles, width, height, gap };
    }

    function paintCardTiles(ctx, ratio, layout, top) {
        const border = 6 * ratio;
        let x = ctx.canvas.width / 2 - layout.width / 2;
        for (const tile of layout.tiles) {
            const y = top + (layout.height - tile.h) / 2;
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
            ctx.shadowBlur = 14 * ratio;
            ctx.shadowOffsetY = 4 * ratio;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(x - border, y - border, tile.w + border * 2, tile.h + border * 2);
            ctx.restore();
            ctx.drawImage(tile.img, tile.rect.x, tile.rect.y, tile.rect.width, tile.rect.height, x, y, tile.w, tile.h);
            cardPhotosDrawn.push(tile.id);
            x += tile.w + layout.gap;
        }
    }

    // Dessin commun d'un carton (lignes de cardLines), à la hauteur choisie
    // — précédé, s'il y en a, de ses photos favorites (`photoIds` ; `mosaic` :
    // vignettes carrées en rangée). Design, police et couleurs : le bloc du
    // thème `points.parcours_cards`, ou ceux de la fiche des caches quand il
    // les reprend (cardAppearance).
    function drawCard(ctx, ratio, text, alpha, photoIds = [], mosaic = false) {
        const W = ctx.canvas.width;
        const H = ctx.canvas.height;
        const look = cardAppearance(paints.cardsSettings(), paints.infoSettings());
        const layout = cardLayout(ctx, text?.lines, look, { ratio, pageFamily: pageFontFamily(), maxWidth: W * 0.92 });
        const photos = photoIds.length ? cardPhotoTiles(ctx, ratio, photoIds, mosaic) : null;
        if (!layout && !photos?.tiles.length) return;
        const margin = 12 * ratio;
        const anchor = cardAnchorY(look.position);
        const boxH = layout?.h || 0;
        let top = Math.max(margin, Math.min(H - boxH - margin, H * anchor - boxH / 2));
        ctx.save();
        ctx.globalAlpha = alpha;
        if (photos?.tiles.length) {
            // Photos puis texte, le tout centré un peu plus bas que le texte seul.
            const between = layout ? 18 * ratio : 0;
            const groupH = photos.height + 12 * ratio + between + boxH;
            const groupTop = Math.max(margin, Math.min(H - groupH - margin, H * (anchor + 0.06) - groupH / 2));
            paintCardTiles(ctx, ratio, photos, groupTop + 6 * ratio);
            top = groupTop + photos.height + 12 * ratio + between;
        }
        if (layout) drawCardBox(ctx, layout, W / 2, top, { width: W });
        ctx.restore();
    }

    // Planche de la journée (option `day_recap`) : la carte s'assombrit
    // comme à la tombée de la nuit, le titre de la journée paraît, puis ses
    // photos en vignettes carrées, l'une après l'autre. Peintes depuis les
    // miniatures (320 px, préchargées pour toutes les photos montrées), la
    // pleine taille à défaut.
    let recapDrawn = null;           // { day, photos } peints à la dernière image (relevé e2e)
    function drawDayRecap(ctx, ratio) {
        recapDrawn = null;
        const { timeline, currentQ, msPerDay, photoDisplay } = S();
        if (!timeline || !photoDisplay?.day_recap) return;
        const recap = dayRecapAt(timeline, currentQ, sceneTimingOptions(msPerDay));
        if (!recap || !(recap.alpha > 0)) return;
        const W = ctx.canvas.width;
        const H = ctx.canvas.height;
        const items = recap.photos.map((id) => ({ id, photo: photoById(id), img: thumbOrFull(id) }))
            .filter((item) => item.photo && item.img);
        const layout = recapSheetLayout(items.length, recap.progress, { width: W, height: H, ratio },
            { tilt: photoDisplay.tilt, reduced: reducedMotion() });
        ctx.save();
        ctx.fillStyle = `rgba(10, 16, 38, ${(0.55 * recap.alpha).toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
        const day = timeline.days[recap.day];
        if (layout.title && day) {
            const title = formatDay(day.date, { weekday: 'long', day: 'numeric', month: 'long' });
            ctx.globalAlpha = recap.alpha;
            ctx.font = `700 ${layout.title.size}px ${pageFontFamily()}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
            ctx.shadowBlur = 8 * ratio;
            ctx.fillStyle = '#ffffff';
            ctx.fillText(title.charAt(0).toUpperCase() + title.slice(1), layout.title.x, layout.title.y);
            ctx.shadowColor = 'transparent';
        }
        const border = Math.max(3, layout.tiles[0]?.size * 0.035 || 0);
        const drawn = [];
        layout.tiles.forEach((tile) => {
            const { id, photo, img } = items[tile.index];
            const alpha = recap.alpha * tile.alpha;
            if (!(alpha > 0)) return;
            const natural = { width: img.naturalWidth, height: img.naturalHeight };
            const rect = photoCropRect(natural, { ...photo, aspect: '1:1', zoom: Math.max(100, photo.zoom || 100) });
            const half = tile.size / 2;
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.translate(tile.x, tile.y);
            if (tile.rotation) ctx.rotate(tile.rotation);
            if (tile.scale !== 1) ctx.scale(tile.scale, tile.scale);
            ctx.shadowColor = 'rgba(0, 0, 0, 0.4)';
            ctx.shadowBlur = 12 * ratio;
            ctx.shadowOffsetY = 4 * ratio;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(-half - border, -half - border, tile.size + border * 2, tile.size + border * 2);
            ctx.shadowColor = 'transparent';
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, rect.x, rect.y, rect.width, rect.height, -half, -half, tile.size, tile.size);
            ctx.restore();
            drawn.push(id);
        });
        ctx.restore();
        recapDrawn = { day: recap.day, photos: drawn, alpha: recap.alpha };
    }

    // Image prête d'une photo : la miniature, sinon la pleine taille.
    function thumbOrFull(id) {
        const thumb = photoThumbs.get(id);
        if (imageReady(thumb)) return thumb;
        const full = photoImages.get(id);
        return imageReady(full) ? full : null;
    }

    function drawDayCard(ctx, ratio) {
        const { playback, timeline, currentQ, msPerDay } = S();
        const card = playback.day_cards ? dayCardAt(timeline, currentQ, sceneTimingOptions(msPerDay)) : null;
        const text = card && card.alpha > 0 ? dayCardText(card.day) : null;
        const photo = text && cardShowsPhotos('day', paints.cardsSettings()) ? currentCardPhotos().days[card.day] : null;
        if (text) drawCard(ctx, ratio, text, card.alpha, photo != null ? [photo] : []);
    }

    function drawOpenCard(ctx, ratio) {
        const { playback, timeline, currentQ, msPerDay } = S();
        const card = playback.day_cards ? openCardAt(timeline, currentQ, sceneTimingOptions(msPerDay)) : null;
        if (!card || !(card.alpha > 0)) return;
        const photo = cardShowsPhotos('open', paints.cardsSettings()) ? currentCardPhotos().open : null;
        drawCard(ctx, ratio, openCardText(), card.alpha, photo != null ? [photo] : []);
    }

    function drawEndCard(ctx, ratio) {
        const { playback, timeline, currentQ, msPerDay } = S();
        const card = playback.day_cards ? endCardAt(timeline, currentQ, sceneTimingOptions(msPerDay)) : null;
        if (!card || !(card.alpha > 0)) return;
        const photos = cardShowsPhotos('end', paints.cardsSettings()) ? currentCardPhotos().end : [];
        drawCard(ctx, ratio, endCardText(), card.alpha, photos, true);
    }

    // Crédits des itinéraires (CGU des fournisseurs), peints en bas à droite
    // de la vidéo (la vidéo ne compose que les canevas de la carte) ; à
    // l'écran ils sont dans l'attribution — voir syncAttribution.
    function drawRouteCredits(ctx, ratio) {
        if (!deps.isRecording()) return;
        const text = deps.routeCredit();
        if (!text) return;
        ctx.save();
        ctx.font = `${Math.round(11 * ratio)}px ${pageFontFamily()}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.lineWidth = 3 * ratio;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        const x = ctx.canvas.width - 8 * ratio;
        const y = ctx.canvas.height - 6 * ratio;
        ctx.strokeText(text, x, y);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.fillText(text, x, y);
        ctx.restore();
    }

    // --- Photos de la lecture --------------------------------------------------

    // Image chargée de chaque photo, pour la carte postale de la lecture et
    // de la vidéo : même origine que la page, le canevas reste exportable.
    const photoImages = new Map();   // id → HTMLImageElement
    const photoThumbs = new Map();   // id → HTMLImageElement (vignettes laissées sur la carte)

    // `?v=` : empreinte du fichier. L'identifiant d'une photo supprimée est
    // réattribué à la suivante (SQLite), et l'image est servie en immutable :
    // sans la version, le navigateur ressortait l'ancienne photo.
    function photoUrl(photo, thumb = false) {
        const version = photo.file ? `?v=${encodeURIComponent(photo.file)}` : '';
        return `${CONFIG.BASE_URL}/api/parcours/${S().selectedId}/photos/${photo.id}/${thumb ? 'thumb' : 'file'}${version}`;
    }

    // Index des photos par id, refait quand la liste est remplacée (un
    // changement de légende ou de cadrage remplace le tableau) : appelé
    // plusieurs fois par carte et par image, une recherche linéaire coûtait
    // ~7 ms par image avec 300 vignettes sur la carte.
    let photoIndex = { photos: null, byId: new Map() };
    function photoById(id) {
        const photos = S().inputs?.photos || null;
        if (photoIndex.photos !== photos) {
            photoIndex = { photos, byId: new Map((photos || []).map((photo) => [photo.id, photo])) };
        }
        return photoIndex.byId.get(id) || null;
    }

    function loadPhotoImage(id, thumb) {
        const cache = thumb ? photoThumbs : photoImages;
        const photo = photoById(id) || { id };
        // Même id, autre fichier (id réattribué après une suppression) :
        // l'image gardée est celle de l'ancienne photo.
        if (cache.get(id)?.photoFile === (photo.file || null)) return;
        const img = new Image();
        img.photoFile = photo.file || null;
        img.decoding = 'async';
        // En pause ou au repos, la prochaine image peinte attendrait un
        // geste : invalider la couche pour que la carte apparaisse dès
        // l'image reçue.
        img.onload = () => playHeadLayer?.changed();
        img.src = photoUrl(photo, thumb);
        cache.set(id, img);
    }

    // Pleine taille préchargée dans une fenêtre autour de la position de
    // lecture : assez d'avance pour finir le téléchargement avant que la
    // carte n'apparaisse, et une marge derrière pour l'effacement et un
    // petit retour en arrière. Les créneaux lointains ne sont pas chargés —
    // sur un long parcours très illustré, l'ouverture ne télécharge plus des
    // centaines de photos 2048 px.
    const PHOTO_AHEAD_Q = 40;     // ~4 jours devant la tête
    const PHOTO_BEHIND_Q = 8;     // effacement + petit retour en arrière
    // Éviction des pleines tailles passées (hors enregistrement) : au-delà de
    // cet écart derrière la tête, l'image est relâchée — un retour dans la
    // fenêtre la recharge depuis le cache disque (en-têtes immutable).
    const PHOTO_EVICT_BEHIND_Q = 40;
    // Attente des photos avant un enregistrement (photosReady) : plafond
    // proportionnel à leur nombre, scrutation cadencée.
    const PHOTO_WAIT_BASE_MS = 3000;
    const PHOTO_WAIT_PER_MS = 30;
    const PHOTO_WAIT_MAX_MS = 30000;
    const PHOTO_WAIT_POLL_MS = 120;

    // Fin d'affichage de chaque photo (dernier créneau + fondu de sortie),
    // mémoïsée par chronologie.
    let photoEndsMemo = { timeline: null, ends: new Map() };
    function photoEnds(timeline) {
        if (photoEndsMemo.timeline !== timeline) {
            const ends = new Map();
            for (const slot of photoSlots(timeline)) {
                const end = slot.toQ + PHOTO_FADE_Q;
                if ((ends.get(slot.photoId) ?? -Infinity) < end) ends.set(slot.photoId, end);
            }
            photoEndsMemo = { timeline, ends };
        }
        return photoEndsMemo.ends;
    }

    // Libère les pleines tailles dont le dernier créneau est assez loin
    // derrière la tête : un long parcours très illustré ne les garde pas
    // toutes en mémoire. Jamais en enregistrement (un saut ou la mosaïque
    // finale ne doit rien re-télécharger) ; les photos des cartons sont
    // épargnées ; les vignettes restent toutes chargées — un id sans
    // créneau n'est pas touché.
    function evictPhotosBehind(timeline, currentQ) {
        if (!timeline || deps.isRecording()) return;
        const horizon = currentQ - PHOTO_EVICT_BEHIND_Q;
        const ends = photoEnds(timeline);
        const cards = new Set(cardPhotoIds());
        for (const id of photoImages.keys()) {
            if (cards.has(id)) continue;
            const end = ends.get(id);
            if (end !== undefined && end < horizon) photoImages.delete(id);
        }
    }

    // Pleines tailles des créneaux proches de `currentQ`. Relancée à chaque
    // image de la lecture : le `break` sur les créneaux triés la rend quasi
    // gratuite, seuls les entrants dans la fenêtre déclenchent un
    // chargement.
    function ensurePhotosNear() {
        const { timeline, currentQ } = S();
        if (!timeline) return;
        for (const slot of photoSlots(timeline)) {
            if (slot.toQ + PHOTO_FADE_Q < currentQ - PHOTO_BEHIND_Q) continue;
            if (slot.fromQ > currentQ + PHOTO_AHEAD_Q) break;
            loadPhotoImage(slot.photoId, false);
        }
        evictPhotosBehind(timeline, currentQ);
    }

    // Charge (une fois) les photos rattachées : la carte postale n'est
    // dessinée qu'une fois l'image décodée. Les miniatures servent aux
    // vignettes laissées sur la carte : des dizaines à chaque image, réduites
    // depuis 320 px plutôt que depuis la photo entière — elles sont toutes
    // chargées, épinglables à n'importe quel moment de la lecture. Les
    // pleines tailles ne le sont que près de la tête, sauf `all`
    // (enregistrement : toute la chronologie est filmée, tout doit être
    // prêt).
    //
    // Les photos sont celles des créneaux de la chronologie (photoSlots) :
    // étapes ET photos en chemin. Avant le 2026-11-23, seules celles des
    // étapes (`photoByStop`) l'étaient — une photo en chemin n'avait pas de
    // miniature et n'était pas attendue avant un enregistrement : elle
    // pouvait manquer dans la vidéo.
    function preloadPhotos(all = false) {
        const { timeline } = S();
        const ids = new Set(photoSlots(timeline).map((slot) => slot.photoId));
        for (const id of ids) if (photoById(id)) loadPhotoImage(id, true);
        // Photos des cartons : quelques-unes, en pleine taille dès l'ouverture
        // (le carton d'ouverture est la première image de la lecture).
        for (const id of cardPhotoIds()) if (photoById(id)) loadPhotoImage(id, false);
        if (all) {
            for (const id of ids) if (photoById(id)) loadPhotoImage(id, false);
        } else {
            ensurePhotosNear();
        }
    }

    const imageReady = (img) => !!img?.complete && img.naturalWidth > 0;

    // Résout `true` dès que toutes les photos de la chronologie sont prêtes
    // (pleine taille décodée ou en échec irrémédiable — la vignette seule ne
    // suffit pas, les cartes postales de la vidéo n'y retombent pas),
    // `false` au plafond ou dès que shouldAbort() devient vrai — choix
    // « filmer sans les photos » ou session d'enregistrement abandonnée.
    // Sans `timeoutMs` explicite, le plafond est proportionnel au nombre de
    // photos (3 s + 30 ms/photo, 30 s au plus) : le décodage de centaines
    // d'images 2048 px dépassait le plafond fixe de 3 s. Un nombre passé
    // seul vaut `{ timeoutMs }` — comme `imagesReady` de l'onglet Images :
    // attendue avant la première frame d'un enregistrement pour qu'une
    // photo encore en vol ne manque pas dans la vidéo. Hors de la page, ou
    // sans photo, résout immédiatement.
    function photosReady(options = {}) {
        const opts = (typeof options === 'number') ? { timeoutMs: options } : (options || {});
        const { timeoutMs, onProgress, shouldAbort } = opts;
        preloadPhotos(true);
        const { timeline } = S();
        const ids = new Set(
            [...photoSlots(timeline).map((slot) => slot.photoId), ...cardPhotoIds()]
                .filter((id) => photoById(id)));
        if (!ids.size) return Promise.resolve(true);
        const cap = Number.isFinite(timeoutMs) ? timeoutMs
            : Math.min(PHOTO_WAIT_MAX_MS, PHOTO_WAIT_BASE_MS + PHOTO_WAIT_PER_MS * ids.size);
        const deadline = Date.now() + cap;
        // Soldée : image complète — décodée (naturalWidth > 0) ou en échec
        // (0, elle n'arrivera pas mieux en attendant).
        const photoDone = (id) => !!photoImages.get(id)?.complete;
        // decode() n'est demandé qu'une fois par image : le relancer à
        // chaque scrutation remettrait sa file de décodage.
        const decodeAsked = new Set();
        return new Promise((resolve) => {
            const tick = () => {
                let ready = 0;
                for (const id of ids) if (photoDone(id)) ready++;
                try { onProgress?.(ready, ids.size); } catch(_) {}
                if (ready === ids.size) { resolve(true); return; }
                if (shouldAbort?.() || Date.now() >= deadline) { resolve(false); return; }
                for (const cache of [photoImages, photoThumbs]) {
                    for (const [id, img] of cache) {
                        if (!ids.has(id) || imageReady(img) || decodeAsked.has(img)) continue;
                        decodeAsked.add(img);
                        img.decode().catch(() => {});
                    }
                }
                setTimeout(tick, PHOTO_WAIT_POLL_MS);
            };
            tick();
        });
    }

    // Photos de la chronologie qui ne figureront pas dans la vidéo : aucune
    // image prête dans les deux caches — échec de chargement, photo absente
    // du parcours, ou encore en vol après le plafond d'attente de
    // l'enregistrement. Affichage « aucune » : elles ne manquent pas,
    // elles sont volontairement masquées.
    function photosMissing() {
        const { timeline, photoDisplay } = S();
        if (!timeline || photoDisplay?.layout === PHOTO_LAYOUT_NONE) return 0;
        const seen = new Set();
        let missing = 0;
        for (const id of [...photoSlots(timeline).map((slot) => slot.photoId), ...cardPhotoIds()]) {
            if (seen.has(id)) continue;
            seen.add(id);
            if (!readyPhotoImage(id)) missing++;
        }
        return missing;
    }

    // Photos de la lecture (lot 9) : mises en page à `currentQ` selon les
    // réglages (parcours_photo_layout.mjs), peintes dans le canevas de la
    // couche de la tête (parcours_photo_draw.mjs), donc filmées. Une photo
    // encore en chargement n'est pas dessinée.
    let lastPhotoCards = [];          // cartes peintes à la dernière image (relevé e2e)
    let lastFlashes = [];             // photos dont l'éclair est peint à la dernière image (relevé e2e)
    let lastPhotoView = null;         // taille du canevas de cette image

    function photoLayoutView(event) {
        const { projected } = S();
        const frameState = event.frameState;
        const toPixel = pixelMapper(event);
        const canvas = event.context.canvas;
        return {
            width: canvas.width,
            height: canvas.height,
            ratio: frameState.pixelRatio || 1,
            stopPixel: (i) => (Number.isFinite(projected[i]?.[0]) ? toPixel(projected[i]) : null),
            // Point d'arrêt d'une photo en chemin.
            pointPixel: (at) => (Array.isArray(at) ? toPixel(ol.proj.fromLonLat(at)) : null),
            aspectOf: (id) => photoAspect(photoById(id)),
            panoramaOf: (id) => isPanorama(photoById(id)),
            captionOf: memoCaption,
            sideMemo,
            reduced: reducedMotion(),
        };
    }

    // Côté `auto` de chaque pile montrée, gardé d'une image à l'autre
    // (photoFrameAt).
    const sideMemo = { timeline: null, sides: new Map() };

    // Légendes composées, par créneau : avec les vignettes laissées sur la
    // carte ou la bande, toutes les photos passées sont remises en page à
    // chaque image — composer chaque légende (dates localisées comprises)
    // coûtait ~10 ms par image pour 300 photos. Refaites quand la
    // chronologie, les photos, les appareils, le gabarit ou le format des
    // heures changent.
    let captionMemo = { key: null, texts: new Map() };
    function memoCaption(slot) {
        const { photoDisplay, timeline, inputs, playback } = S();
        const key = [timeline, inputs?.photos, inputs?.cameras, photoDisplay.caption, playback.hours];
        if (!captionMemo.key || key.some((value, i) => value !== captionMemo.key[i])) {
            captionMemo = { key, texts: new Map() };
        }
        let text = captionMemo.texts.get(slot.order);
        if (text === undefined) {
            text = photoCaptionFor(slot);
            captionMemo.texts.set(slot.order, text);
        }
        return text;
    }

    // Légende d'une photo selon le gabarit des réglages. L'heure est celle de
    // la photo quand elle est de confiance (téléphone, appareil recalé),
    // sinon celle de l'étape — dans le format choisi pour {heure}.
    function photoCaptionFor(slot) {
        const { photoDisplay, timeline, inputs, playback } = S();
        if (!photoDisplay.caption || !timeline) return '';
        const photo = photoById(slot.photoId);
        // Photo en chemin : pas d'étape ({etape} vide), sa journée.
        const stop = slot.route ? null : timeline.stops[slot.stop];
        const day = timeline.days[slot.route ? slot.day : stop?.day];
        const offsets = cameraOffsets(inputs?.cameras);
        const clockValue = photo && photoTimeTrusted(photo) ? photoClock(photo, offsets) : null;
        const heure = clockValue
            ? formatClock(clockValue.minutes, false, playback.hours, slotLabels())
            : formatClock(stop?.arrivalMin, stop?.confidence !== CONFIDENCE_ANCHORED, playback.hours, slotLabels());
        return photoCaptionText(photoDisplay.caption, {
            legende: photo?.caption || '',
            etape: stop ? stopLabel(stop) : '',
            heure,
            jour: day ? String(day.dayNumber) : '',
            date: day ? formatDay(day.date, { weekday: 'short', day: 'numeric', month: 'short' }) : '',
        });
    }

    // Couleur de la journée d'un créneau (cercle des médaillons, nombre de
    // photos) : celle de son étape, ou du trajet d'une photo en chemin.
    function slotDayColor(slot) {
        const { timeline } = S();
        const index = slot?.route
            ? legDayIndex(timeline.legs[slot.leg])
            : paints.dayIndexes().byKey.get(timeline.stops[slot?.stop]?.key) ?? 0;
        return dayColor(index, paints.stopStyle().day_palette);
    }

    // Vignettes posées, préparées une fois : réduire la miniature en qualité
    // haute (et flouter l'ombre) à chaque image coûtait ~0,09 ms par vignette
    // en rendu logiciel (Chromium sans accélération : 26 ms pour 300 en
    // 1080p, 77 ms en capture deux fois plus fine), ~0,005 ms en recopie
    // d'un petit canevas. Clé : tout ce qui change le dessin d'une vignette
    // posée (image, taille, cadre, inclinaison, forme, cercle) ; l'opacité
    // est appliquée à la recopie. Oubliées après PIN_SPRITE_IDLE images sans
    // servir.
    const PIN_SPRITE_IDLE = 120;
    const pinSprites = new Map();     // clé → { canvas, img, usedAt }
    let spriteFrame = 0;

    function pinSprite(card, img, photo, ratio) {
        if (typeof document === 'undefined') return null;
        const key = [card.photoId, card.round, card.pinSize, card.scale, card.rotation, card.frame.kind,
            card.w, card.h, card.ring, card.grey, ratio].join('|');
        let entry = pinSprites.get(key);
        if (!entry || entry.img !== img) {
            // Le carré qui contient la carte tournée, son ombre et son scotch.
            const span = card.round >= 1 ? card.pinSize : Math.hypot(card.cardW, card.cardH) * card.scale;
            const size = Math.ceil(span * 1.15 + 24 * ratio);
            const canvas = entry?.canvas || document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const sctx = canvas.getContext('2d');
            const local = { ...card, x: size / 2, y: size / 2, dx: 0, dy: 0, alpha: 1 };
            if (card.round >= 1) drawPhotoMedallion(sctx, local, img, photo, { ring: card.ring, ratio });
            else drawPhotoCard(sctx, local, img, photo, { font: pageFontFamily(), ratio });
            entry = { canvas, img, usedAt: spriteFrame };
            pinSprites.set(key, entry);
        }
        entry.usedAt = spriteFrame;
        return entry.canvas;
    }

    function prunePinSprites() {
        for (const [key, entry] of pinSprites) {
            if (spriteFrame - entry.usedAt > PIN_SPRITE_IDLE) pinSprites.delete(key);
        }
    }

    // Mise en page des photos de l'image, faite une fois avant les fiches
    // (qui évitent les miniatures) et peinte en deux passes. null sans
    // chronologie.
    function preparePhotoFrame(event) {
        const { timeline, currentQ, photoDisplay } = S();
        lastPhotoCards = [];
        lastFlashes = [];
        if (!timeline) return null;
        ensurePhotosNear();
        const view = photoLayoutView(event);
        lastPhotoView = { width: view.width, height: view.height, ratio: view.ratio };
        // Mouvement réduit : entrée au fondu, jamais de Ken Burns ni d'éclair.
        const display = reducedMotion()
            ? { ...photoDisplay, effect: 'fade', ken_burns: false, flash: false }
            : photoDisplay;
        const { cards } = photoFrameAt(timeline, currentQ, display, view);
        spriteFrame += 1;
        if (spriteFrame % 30 === 0) prunePinSprites();
        return { view, display, cards };
    }

    // Miniature : vignette posée sur la carte (ou médaillon), ou vignette
    // au repos dans la bande — pas une photo montrée ni en mouvement.
    function isMiniatureCard(card) {
        return !!card.pinned || (!!card.thumb && !card.strip);
    }

    // Boîte d'une carte à l'écran (px réels), inclinaison comprise.
    function photoCardRect(card) {
        const cx = card.x + card.dx;
        const cy = card.y + card.dy;
        let w;
        let h;
        if (card.round >= 1) {
            w = h = card.pinSize;
        } else {
            const cw = card.cardW * card.scale;
            const ch = card.cardH * card.scale;
            const cos = Math.abs(Math.cos(card.rotation || 0));
            const sin = Math.abs(Math.sin(card.rotation || 0));
            w = cw * cos + ch * sin;
            h = cw * sin + ch * cos;
        }
        return { x: cx - w / 2, y: cy - h / 2, w, h };
    }

    // `below` : miniatures (et éclairs, dessous), peintes sous les fiches ;
    // sinon les autres cartes, par-dessus.
    function drawPhotoCards(event, frame, below) {
        if (!frame) return;
        const { timeline, currentQ } = S();
        const { view, display, cards } = frame;
        const ctx = event.context;
        // Éclairs sous les cartes : la photo sort de la lumière.
        if (below && display.flash && display.layout !== PHOTO_LAYOUT_NONE) {
            for (const { slot, progress } of photoFlashesAt(timeline, currentQ)) {
                const point = slot.route ? view.pointPixel(slot.at) : view.stopPixel(slot.stop);
                if (!point) continue;
                drawShutterFlash(ctx, point, progress, view.ratio);
                lastFlashes.push(slot.photoId);
            }
        }
        const font = pageFontFamily();
        const slots = photoSlots(timeline);
        for (const card of cards) {
            if (isMiniatureCard(card) !== below) continue;
            // Vignette (posée, médaillon, case de la bande) : la miniature,
            // toutes chargées et jamais évincées — la pleine taille d'une
            // photo loin derrière la tête est relâchée hors enregistrement.
            const thumb = card.pinned || card.round || card.thumb ? photoThumbs.get(card.photoId) : null;
            let img = imageReady(thumb) ? thumb : photoImages.get(card.photoId);
            // Bande complète : la photo qui sort de sa case part de la
            // miniature, qu'elle garde tant que la pleine taille n'est pas là.
            if (!imageReady(img) && card.strip) img = photoThumbs.get(card.photoId);
            if (!imageReady(img)) continue;
            const photo = photoById(card.photoId);
            if (card.round || card.badge) card.ring = slotDayColor(slots[card.slot]);
            drawPhotoLeader(ctx, card, view.ratio);
            // Vers le médaillon : la carte s'efface pendant qu'il paraît.
            // Vignette posée ou immobile dans la bande complète : préparée
            // une fois (pinSprite), recopiée ensuite.
            const round = card.round || 0;
            const sprite = card.pinned || card.sprite ? pinSprite(card, img, photo, view.ratio) : null;
            if (sprite) {
                ctx.save();
                ctx.globalAlpha = card.alpha;
                ctx.drawImage(sprite, card.x + card.dx - sprite.width / 2, card.y + card.dy - sprite.height / 2);
                ctx.restore();
            } else if (round < 1) {
                drawPhotoCard(ctx, round ? { ...card, alpha: card.alpha * (1 - round) } : card, img, photo,
                    { font, ratio: view.ratio });
            }
            if (round > 0 && !sprite) drawPhotoMedallion(ctx, card, img, photo, { ring: card.ring, ratio: view.ratio });
            if (card.badge) {
                drawPinBadge(ctx, card, { color: card.ring, text: contrastTextColor(card.ring), font, ratio: view.ratio });
            }
            lastPhotoCards.push(card);
        }
    }

    // Aperçu en pause calé sur une photo : la lecture s'ouvre en pause (si
    // elle ne tourne pas) et saute au milieu du premier temps de la photo.
    function previewPhoto(photoId) {
        const { timeline } = S();
        if (!timeline) return false;
        const slot = photoSlots(timeline).find((s) => s.photoId === photoId);
        if (!slot) return false;
        if (deps.previewState() === 'idle' && !deps.startPreview()) return false;
        if (deps.previewState() !== 'paused') return false;
        const q = Math.floor(slot.fromQ + Math.min(5, (slot.toQ - slot.fromQ) / 2));
        const ok = deps.seekTo(dateOfDayIndex(deps.quantumBase, q)) !== false;
        if (ok) ensurePhotosNear();
        return ok;
    }

    function clearImages() {
        photoImages.clear();
        photoThumbs.clear();
        pinSprites.clear();
    }

    function evictImage(id) {
        photoImages.delete(id);
        photoThumbs.delete(id);
        for (const key of pinSprites.keys()) if (key.startsWith(`${id}|`)) pinSprites.delete(key);
    }

    function imageStats() {
        return {
            loaded: [...photoImages.values()].filter(imageReady).length,
            thumbs: [...photoThumbs.values()].filter(imageReady).length,
            pinSprites: pinSprites.size,
        };
    }

    function infoCacheStats() {
        const accents = {};
        const contents = {};
        for (const [key, sprite] of infoLayoutMemo.sprites) accents[key] = sprite.accent ?? null;
        for (const [key, entry] of infoLayoutMemo.layouts) contents[key] = JSON.parse(entry.contentKey);
        return {
            layouts: infoLayoutMemo.layouts.size,
            contents,
            sprites: infoLayoutMemo.sprites.size,
            sideMemory: infoSideMemory.size,
            lastDrawn: infoLastDrawn.size,
            visibility: infoVisibility.size(),
            accents,
        };
    }

    function clearInfo() {
        infoVisibility.reset();
        infoLastDrawn = new Map();
        infoSideMemory.clear();
        infoDrawn = emptyInfoDrawn();
        invalidateInfoMemo();
    }

    // Couleur pleine du trait du trajet `legIndex` (journée ou mode selon le
    // thème) : repli de la vue 3D (parcours_3d.js) hors température segmentée.
    function legTrailColor(legIndex) {
        const leg = S().timeline?.legs[legIndex];
        return leg ? trailOptions(legDayIndex(leg), legTone(legIndex)).solid : null;
    }

    // Tonalités des tronçons du trajet en mode température (null hors de ce
    // mode ou la nuit) : même source que le dessin 2D, pour la vue 3D.
    function legTrailToneSegments(legIndex) {
        return legToneSegments(legIndex);
    }

    // Relevé du trait réellement groupé/dessiné (tests) : tonalité entière,
    // couleur résolue et nombre de polylignes de chaque groupe terminé ;
    // tronçons du trajet en cours dans l'ordre du chemin.
    function trailDrawn() {
        const done = trailGroups ? [...trailGroups.groups.values()].map((g) => ({
            kind: g.kind,
            dayIndex: g.dayIndex,
            tone: g.tone,
            color: trailOptions(g.dayIndex, g.tone).solid,
            parts: g.coords.length,
        })) : [];
        const { timeline } = S();
        const current = frame().trail.current;
        const dayIndex = current && timeline ? legDayIndex(timeline.legs[current.leg]) : 0;
        return {
            done,
            current: current ? {
                leg: current.leg,
                progress: current.progress,
                pieces: currentTrailPieces.map((piece) => ({
                    segment: piece.segment,
                    tone: piece.tone,
                    color: trailOptions(dayIndex, piece.tone).solid,
                })),
            } : null,
        };
    }

    return {
        legTrailColor,
        legTrailToneSegments,
        trailDrawn,
        ensureLayers,
        hideLayers,
        layersVisible,
        trailLayer: () => playTrailLayer,
        reset,
        stopsDrawn: () => playStopsDrawn,
        headGlyph,
        preloadPhotos,
        photosReady,
        photosMissing,
        reducedMotion,
        clearImages,
        evictImage,
        imageStats,
        infoCacheStats,
        clearInfo,
        lastPhotoView: () => lastPhotoView,
        lastPhotoCards: () => lastPhotoCards,
        lastFlashes: () => lastFlashes,
        cardPhotos: () => {
            const c = currentCardPhotos();
            return { open: c.open, days: [...c.days], end: [...c.end] };
        },
        lastCardPhotos: () => cardPhotosDrawn,
        lastRecap: () => recapDrawn,
        lastInfo: () => infoDrawn,
        drawNearLabels,
        drawInfoFixedPreview,
        previewPhoto,
        trailOptions,
        lastAmbience: () => ambienceDrawn,
        lastUmbrella: () => +umbrellaDrawn.toFixed(3),
        // Pastille météo de la dernière image (relevé e2e), null sans elle.
        lastWeatherBadge: () => (weatherBadge ? {
            sky: weatherBadge.badge.sky, night: weatherBadge.badge.night, temp: weatherBadge.badge.temp,
            alpha: weatherBadge.alpha, rect: Object.values(weatherBadge.rect).map(Math.round),
        } : null),
        // Légende des températures de la dernière image (relevé e2e).
        lastTemperatureLegend: () => (temperatureLegend ? {
            temp: temperatureLegend.temp, text: temperatureLegend.text, alpha: temperatureLegend.alpha,
            rect: Object.values(temperatureLegend.rect).map(Math.round),
        } : null),
        dayCardText,
        openCardText,
        endCardText,
    };
}
