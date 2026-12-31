// Peintures des étapes du plan et de la lecture : pastilles numérotées
// (couleur par nature ou par journée), lieux et bases (pictogramme), piles et
// éventails, halo de survol, mise en avant des PF donnés et des DNF
// (symbole, halo, agrandissement), lignes de journées, points
// du thème (« pastilles » off). Tout est fonction du bloc
// `points.parcours_style` du thème (parcours_style.mjs) et de la
// reconstruction — mémoïsé par objet de réglages (`styleMemo.cache`), refait
// au remplacement du style ou de la reconstruction.
//
// État lu par injection : options de points du thème (`getPoint`),
// reconstruction (`getOrdered`), pile ouverte (`getFan`), sonde de glyphes
// Tabler (`tablerGlyph`, partagée avec la tête de lecture).
import { CATEGORY_ICONS, KIND_ICONS } from './parcours_labels.mjs';
import { KIND_BASE, KIND_PLACE } from './parcours_reconstruct.mjs';
import {
    EMPHASIS_SYMBOLS,
    emphasisBadge,
    emphasisHalo,
    emphasisScale,
    hexToRgba,
    normalizeParcoursStyle,
    numberFontPx,
    paintTextColor,
    stopNumberLabels,
    stopEmphasisKinds,
    stopPaint,
    themeNumberBadge,
    trailColorFor,
} from './parcours_style.mjs';
import { normalizeParcoursInfo } from './parcours_info.mjs';
import { normalizeParcoursCards } from './parcours_cards.mjs';

const PLAN_LINE_ALPHA = 0.55;
// Éventail d'une pile ouverte : les étapes à leur place autour du centre,
// reliées à lui par un fil, au-dessus du reste du plan (zIndex).
const FAN_Z = 20;
// Rendu « points du thème » : disque invisible qui garde l'étape cliquable.
const HIT_FILL = 'rgba(255, 255, 255, 0.01)';

// Taille du symbole dans son rond : les glyphes étroits (« ! », « ? »)
// peuvent être plus grands que le cœur ou la croix.
function symbolFontFactor(symbol) {
    if (symbol === 'exclamation' || symbol === 'question') return 1.5;
    if (symbol === 'cross') return 1.15;
    return 1.4;
}

// deps : { getPoint, getOrdered, getFan, isSelectedFeature, getGcColors, tablerGlyph, renderTheme }
export function createParcoursPaints(deps) {
    // Apparence des étapes et du trait : bloc du thème `points.parcours_style`
    // (parcours_style.mjs). Normalisé une fois par objet de réglages — l'onglet
    // Style et le chargement d'un thème le REMPLACENT, ils ne le modifient pas
    // en place — avec les styles OpenLayers qui en découlent (`cache`), refaits
    // au changement.
    let styleMemo = { raw: undefined, overrides: undefined, value: null, cache: new Map() };

    // Le style effectif pose les surcharges éparses du parcours ouvert (lot
    // 4 de l'ergonomie 3D) sur le bloc du thème, qui sert de défaut — objets
    // remplacés, jamais modifiés en place : la mémoïsation compare leurs
    // identités.
    function stopStyle() {
        const raw = deps.getPoint()?.parcoursStyle;
        const overrides = deps.getStyleOverrides?.() || null;
        if (styleMemo.raw !== raw || styleMemo.overrides !== overrides || !styleMemo.value) {
            const base = normalizeParcoursStyle(raw);
            const value = overrides && Object.keys(overrides).length
                ? normalizeParcoursStyle(overrides, base) : base;
            styleMemo = { raw, overrides, value, cache: new Map() };
        }
        return styleMemo.value;
    }

    // Fiche des caches : bloc du thème `points.parcours_info`
    // (parcours_info.mjs), normalisé une fois par objet de réglages — même
    // contrat que `stopStyle` (remplacé, jamais modifié en place).
    let infoMemo = { raw: undefined, value: null };

    function infoSettings() {
        const raw = deps.getPoint()?.parcoursInfo;
        if (infoMemo.raw !== raw || !infoMemo.value) infoMemo = { raw, value: normalizeParcoursInfo(raw) };
        return infoMemo.value;
    }

    // Cartons de la lecture : bloc du thème `points.parcours_cards`
    // (parcours_cards.mjs), même contrat.
    let cardsMemo = { raw: undefined, overrides: undefined, value: null };

    function cardsSettings() {
        const raw = deps.getPoint()?.parcoursCards;
        const overrides = deps.getCardsOverrides?.() || null;
        if (cardsMemo.raw !== raw || cardsMemo.overrides !== overrides || !cardsMemo.value) {
            const base = normalizeParcoursCards(raw);
            cardsMemo = {
                raw, overrides,
                value: overrides && Object.keys(overrides).length
                    ? normalizeParcoursCards(overrides, base) : base,
            };
        }
        return cardsMemo.value;
    }

    function cachedStyle(key, build) {
        stopStyle();
        if (!styleMemo.cache.has(key)) styleMemo.cache.set(key, build(styleMemo.value));
        return styleMemo.cache.get(key);
    }

    function kindColor(kind) {
        const colors = stopStyle().colors;
        return colors[kind] || colors.find;
    }

    // Rang de la journée de chaque étape (clé) et de chaque date, dans la plage
    // du parcours (jours vides compris) : index de la couleur par journée.
    let dayMemo = { ordered: null, byKey: new Map(), byDate: new Map() };

    function dayIndexes() {
        const ordered = deps.getOrdered();
        if (dayMemo.ordered !== ordered) {
            const byKey = new Map();
            const byDate = new Map();
            (ordered?.days || []).forEach((day, i) => {
                byDate.set(day.date, i);
                for (const stop of day.stops) byKey.set(stop.key, i);
                for (const stop of day.excluded || []) byKey.set(stop.key, i);
            });
            dayMemo = { ordered, byKey, byDate };
        }
        return dayMemo;
    }

    // Peinture d'une étape (`{ key, kind, type }`) selon « Couleur des étapes » :
    // par nature, par journée, par type de cache (couleurs Geocaching).
    function paintOfStop(stop) {
        return stopPaint(stop, stopStyle(), {
            dayIndex: dayIndexes().byKey.get(stop.key) ?? 0,
            typeColors: deps.getGcColors() || null,
        });
    }

    function featurePaint(feature) {
        return paintOfStop({ key: feature.get('key'), kind: feature.get('kind'), type: feature.get('type') });
    }

    // Numéro affiché de chaque étape (clé → texte), selon le réglage « Numéros
    // des étapes » : recalculé quand la reconstruction ou le réglage change.
    let labelMemo = { ordered: null, numbers: null, labels: new Map() };

    function currentStopLabels() {
        const { numbers } = stopStyle();
        const ordered = deps.getOrdered();
        if (labelMemo.ordered !== ordered || labelMemo.numbers !== numbers) {
            labelMemo = { ordered, numbers, labels: stopNumberLabels(ordered, numbers) };
        }
        return labelMemo.labels;
    }

    // Halo dessiné sous l'étape dont la ligne est survolée (et réciproquement).
    // Anneau en pointillés : point provisoire, posé au clic, en attente de la
    // validation du formulaire. Rayon : 6 px de plus que la pastille.
    function haloStyle(draft = false) {
        return cachedStyle(draft ? 'halo:draft' : 'halo', ({ size }) => new ol.style.Style({
            image: new ol.style.Circle({
                radius: size + 6,
                fill: new ol.style.Fill({ color: `rgba(32, 107, 196, ${draft ? 0.10 : 0.18})` }),
                stroke: new ol.style.Stroke({ color: 'rgba(32, 107, 196, 0.9)', width: 2, lineDash: draft ? [5, 4] : undefined }),
            }),
        }));
    }

    // Halo des étapes sélectionnées dans la liste (sélection multiple) : plus
    // appuyé que le survol, pour rester lisible quand on survole une autre
    // étape.
    function selectedHaloStyle() {
        return cachedStyle('halo:selected', ({ size }) => new ol.style.Style({
            image: new ol.style.Circle({
                radius: size + 6,
                fill: new ol.style.Fill({ color: 'rgba(32, 107, 196, 0.32)' }),
                stroke: new ol.style.Stroke({ color: 'rgba(32, 107, 196, 1)', width: 3 }),
            }),
        }));
    }

    // Halo d'une feature du plan : sélection, sinon survol ou déplacement armé.
    function haloOf(feature) {
        if (deps.isSelectedFeature?.(feature)) return selectedHaloStyle();
        return feature.get('hovered') || feature.get('moving') ? haloStyle() : null;
    }

    // Classe d'icône de catégorie portée par une feature du plan (lieu, base ou
    // brouillon de pose) : « custom » lit l'icône libre.
    function featureIconClass(feature) {
        return stopIconClass(feature.get('category'), feature.get('icon'));
    }

    function stopIconClass(category, icon) {
        if (category === 'custom') return /^ti-[a-z0-9-]+$/.test(icon || '') ? icon : null;
        return CATEGORY_ICONS[category] || null;
    }

    function pointStyle(feature) {
        const kind = feature.get('kind');
        const fan = deps.getFan();
        // Étape cachée dans une pile, ou pile ouverte en éventail : rien (ni
        // dessin ni clic) — la pile ou l'éventail la représente.
        if (feature.get('stacked') || (fan && fan.repKey === feature.get('key'))) return null;
        const pile = (feature.get('stackKeys')?.length || 0) > 1;
        const kinds = featureEmphasisKinds(feature);
        const scale = emphasisGrowth(kinds);
        let normal;
        if (kind === KIND_BASE || kind === KIND_PLACE) {
            normal = placeStyle(kind, featureIconClass(feature));
        } else if (stopStyle().render === deps.renderTheme) {
            normal = themeNumberStyle(featurePaint(feature), featureLabel(feature), { hit: true });
        } else {
            normal = pile ? [pileShadowStyle(featurePaint(feature)), numberedStyle(feature)] : numberedStyle(feature);
            if (scale !== 1) normal = Array.isArray(normal) ? normal.map((s) => grownStyle(s, scale)) : grownStyle(normal, scale);
        }
        const styles = [
            ...emphasisHaloStyles(kinds, pile, scale),
            ...(Array.isArray(normal) ? normal : [normal]),
            ...emphasisMarkStyles(kinds, pile, scale),
        ];
        const halo = haloOf(feature);
        return halo ? [halo, ...styles] : (styles.length === 1 ? styles[0] : styles);
    }

    // Mise en avant (bloc `emphasis` du thème) : catégories d'une feature
    // d'étape du plan (`favorite` : PF donné, `dnf`) — une pile : celles de
    // ses étapes (`stackEmphasis`, posé par parcours_plan.mjs).
    function featureEmphasisKinds(feature) {
        const kind = feature.get('kind');
        if (kind === KIND_BASE || kind === KIND_PLACE) return [];
        if ((feature.get('stackKeys')?.length || 0) > 1) return feature.get('stackEmphasis') || [];
        return stopEmphasisKinds({ kind, favorite: feature.get('favorite') });
    }

    // Symbole de la catégorie `kind` affiché sur une feature du plan.
    function featureShowsMark(feature, kind) {
        return !!stopStyle().emphasis[kind]?.mark && featureEmphasisKinds(feature).includes(kind);
    }

    function featureShowsFavorite(feature) {
        return featureShowsMark(feature, 'favorite');
    }

    // Agrandissement des pastilles mises en avant (rendu « pastilles » : les
    // points du thème sont dessinés par leur couche WebGL).
    function emphasisGrowth(kinds) {
        if (!kinds?.length || stopStyle().render === deps.renderTheme) return 1;
        return emphasisScale(stopStyle().emphasis, kinds);
    }

    // Rayon du marqueur auquel symbole et halo s'accrochent : la pastille
    // (une pile : un peu plus grande ; agrandie de `scale`), ou le point du
    // thème.
    function emphasisBaseRadius(pile = false, scale = 1) {
        const style = stopStyle();
        if (style.render === deps.renderTheme) return themePointRadius();
        return Math.round((pile ? style.size + 2 : style.size) * scale * 4) / 4;
    }

    // Symboles des catégories `kinds` dont la marque est active : le premier
    // en haut à gauche, le second en bas à gauche (emphasisBadge).
    function emphasisMarkStyles(kinds, pile = false, scale = 1) {
        const emphasis = stopStyle().emphasis;
        const shown = (kinds || []).filter((kind) => emphasis[kind]?.mark);
        return shown.map((kind, slot) => emphasisMarkStyle(kind, slot, emphasisBaseRadius(pile, scale)));
    }

    // Symbole sur un rond blanc cerclé de la couleur de la catégorie.
    function emphasisMarkStyle(kind, slot, base) {
        return cachedStyle(`emph:mark:${kind}:${slot}:${base}`, ({ emphasis }) => {
            const entry = emphasis[kind];
            const { radius, offset } = emphasisBadge(base, slot);
            return new ol.style.Style({
                image: new ol.style.Circle({
                    radius,
                    displacement: offset,
                    fill: new ol.style.Fill({ color: '#ffffff' }),
                    stroke: new ol.style.Stroke({ color: entry.color, width: 1.5 }),
                }),
                text: new ol.style.Text({
                    text: EMPHASIS_SYMBOLS[entry.symbol] || EMPHASIS_SYMBOLS.heart,
                    font: `700 ${Math.max(8, Math.round(radius * symbolFontFactor(entry.symbol)))}px system-ui, sans-serif`,
                    fill: new ol.style.Fill({ color: entry.color }),
                    // Texte : y vers le bas, à l'inverse de `displacement`.
                    offsetX: offset[0],
                    offsetY: -offset[1] + 0.5,
                }),
            });
        });
    }

    // Halos des catégories `kinds` qui en ont un, sous la pastille.
    function emphasisHaloStyles(kinds, pile = false, scale = 1) {
        const emphasis = stopStyle().emphasis;
        const out = [];
        for (const kind of kinds || []) {
            if (emphasis[kind]?.halo && emphasis[kind].halo !== 'none') {
                out.push(emphasisHaloStyle(kind, emphasisBaseRadius(pile, scale)));
            }
        }
        return out;
    }

    function emphasisHaloStyle(kind, base) {
        return cachedStyle(`emph:halo:${kind}:${base}`, ({ emphasis }) => {
            const entry = emphasis[kind];
            const halo = emphasisHalo(entry.halo, base);
            return new ol.style.Style({
                image: new ol.style.Circle({
                    radius: halo.radius,
                    fill: halo.fillAlpha ? new ol.style.Fill({ color: hexToRgba(entry.color, halo.fillAlpha) }) : undefined,
                    stroke: new ol.style.Stroke({ color: hexToRgba(entry.color, halo.strokeAlpha), width: halo.width }),
                }),
            });
        });
    }

    // Pastille agrandie : copie à l'échelle, décalages compris, mémorisée par
    // style et facteur (le cache de styles est refait au changement de
    // réglages, ces copies avec lui).
    let grownMemo = { cache: null, copies: new WeakMap() };

    function grownStyle(style, scale) {
        if (!style || scale === 1) return style;
        if (grownMemo.cache !== styleMemo.cache) grownMemo = { cache: styleMemo.cache, copies: new WeakMap() };
        let variants = grownMemo.copies.get(style);
        if (!variants) grownMemo.copies.set(style, (variants = new Map()));
        if (!variants.has(scale)) {
            const copy = style.clone();
            const image = copy.getImage();
            if (image) {
                image.setScale(scale);
                const shift = image.getDisplacement();
                if (shift[0] || shift[1]) image.setDisplacement([shift[0] * scale, shift[1] * scale]);
            }
            const text = copy.getText();
            if (text) {
                text.setScale(scale);
                text.setOffsetX(text.getOffsetX() * scale);
                text.setOffsetY(text.getOffsetY() * scale);
            }
            variants.set(scale, copy);
        }
        return variants.get(scale);
    }

    // Pastille d'une étape comptée, avec son numéro (aucun : pastille seule).
    // Le texte passe en sombre sur une couleur claire ; trois chiffres et plus
    // sont écrits plus petit pour tenir dans la pastille. Pastille creuse (DNF
    // hors couleur par nature) : fond blanc, contour et numéro de la couleur.
    function numberedStyle(feature) {
        return numberedStyleFor(featurePaint(feature), featureLabel(feature),
            { pile: (feature.get('stackKeys')?.length || 0) > 1 });
    }

    // Numéro affiché par une feature d'étape : celui de sa pile si elle en est
    // la tête.
    function featureLabel(feature) {
        return feature.get('stackLabel') || feature.get('label') || '';
    }

    function paintedCircle(paint, radius, width, extra = {}) {
        return new ol.style.Circle({
            radius,
            fill: new ol.style.Fill({ color: paint.hollow ? '#ffffff' : paint.fill }),
            stroke: new ol.style.Stroke({ color: paint.hollow ? paint.fill : '#ffffff', width: paint.hollow ? width + 0.5 : width }),
            ...extra,
        });
    }

    // Pile : pastille un peu plus grande, posée sur une seconde (pileShadowStyle).
    function numberedStyleFor(paint, label, { pile = false } = {}) {
        return cachedStyle(`stop:${paint.fill}:${paint.hollow ? 1 : 0}:${label}:${pile ? 1 : 0}`, ({ size }) => new ol.style.Style({
            image: paintedCircle(paint, pile ? size + 2 : size, 2),
            text: label ? new ol.style.Text({
                text: label,
                font: `600 ${numberFontPx(pile ? size + 2 : size, label)}px system-ui, sans-serif`,
                fill: new ol.style.Fill({ color: paintTextColor(paint) }),
            }) : undefined,
        }));
    }

    // Seconde pastille d'une pile, décalée en haut à droite derrière la
    // première : on voit qu'il y en a plusieurs.
    function pileShadowStyle(paint) {
        return cachedStyle(`pile:${paint.fill}:${paint.hollow ? 1 : 0}`, ({ size }) => new ol.style.Style({
            image: paintedCircle(paint, size + 2, 2, { displacement: [4, 4] }),
        }));
    }

    function fanStopStyle(feature) {
        const base = numberedStyleFor(featurePaint(feature), feature.get('label') || '');
        const style = cachedStyle(`fan:${featurePaint(feature).fill}:${featurePaint(feature).hollow ? 1 : 0}:${feature.get('label') || ''}`,
            () => {
                const copy = base.clone();
                copy.setZIndex(FAN_Z + 2);
                return copy;
            });
        const styles = [style];
        const kinds = featureEmphasisKinds(feature);
        emphasisMarkStyles(kinds).forEach((mark, slot) => {
            styles.push(cachedStyle(`fan:mark:${kinds.join(',')}:${slot}`, () => {
                const copy = mark.clone();
                copy.setZIndex(FAN_Z + 3);
                return copy;
            }));
        });
        const halo = haloOf(feature);
        return halo ? [halo, ...styles] : styles;
    }

    function fanLineStyle() {
        return cachedStyle('fan:line', () => new ol.style.Style({
            stroke: new ol.style.Stroke({ color: 'rgba(33, 37, 41, 0.55)', width: 1.5 }),
            zIndex: FAN_Z,
        }));
    }

    function fanCenterStyle() {
        return cachedStyle('fan:center', () => new ol.style.Style({
            image: new ol.style.Circle({
                radius: 4,
                fill: new ol.style.Fill({ color: 'rgba(33, 37, 41, 0.75)' }),
                stroke: new ol.style.Stroke({ color: '#ffffff', width: 1.5 }),
            }),
            zIndex: FAN_Z + 1,
        }));
    }

    // Rayon approché du point du thème (centre + contour), pour poser le numéro
    // à côté.
    function themePointRadius() {
        const point = deps.getPoint() || {};
        // Icônes : demi-largeur de l'icône (`iconSize` px, cf. buildPointStyle) —
        // sur le rayon vectoriel, le numéro chevauchait l'icône.
        if (point.mode === 'icone') return Math.max(1, parseInt(point.iconSize, 10) || 24) / 2;
        const center = Math.max(1, parseInt(point.center?.size, 10) || 3);
        const border = point.border?.mode === 'none' ? 0 : Math.max(0, parseInt(point.border?.size, 10) || 0) / 5;
        return center + border;
    }

    // Rendu « points du thème » : le point est celui du thème (couche WebGL) ;
    // le plan n'y ajoute que le numéro, dans une petite pastille en haut à
    // droite (rien sans numéro). Au repos (`hit`), un disque invisible de la
    // taille d'une pastille garde l'étape survolable et cliquable.
    function themeNumberStyle(paint, label, { hit = false } = {}) {
        const themeRadius = themePointRadius();
        const key = `theme:${paint.fill}:${paint.hollow ? 1 : 0}:${label}:${hit ? 1 : 0}:${themeRadius}`;
        return cachedStyle(key, ({ size }) => {
            const styles = [];
            if (hit) {
                styles.push(new ol.style.Style({
                    image: new ol.style.Circle({ radius: Math.max(size, themeRadius), fill: new ol.style.Fill({ color: HIT_FILL }) }),
                }));
            }
            if (label) {
                const { radius, offset } = themeNumberBadge(size, themeRadius);
                styles.push(new ol.style.Style({
                    image: paintedCircle(paint, radius, 1.5, { displacement: offset }),
                    text: new ol.style.Text({
                        text: label,
                        font: `600 ${numberFontPx(radius, label)}px system-ui, sans-serif`,
                        fill: new ol.style.Fill({ color: paintTextColor(paint) }),
                        // Texte : y vers le bas, à l'inverse de `displacement`.
                        offsetX: offset[0],
                        offsetY: -offset[1],
                    }),
                }));
            }
            return hit ? styles : (styles[0] || null);
        });
    }

    // Lieu : rond ; base : carré — à la couleur du type (thème, violet et
    // anthracite par défaut), avec au centre, en blanc, le pictogramme de la
    // catégorie (à défaut, celui du type : drapeau, maison). Un seul symbole,
    // lisible d'un coup d'œil. Sans la police chargée : la forme seule (la clé
    // change quand elle arrive). Communs au plan et à la lecture, à l'échelle
    // des pastilles.
    function placeStyle(kind, iconClass = null) {
        const glyph = deps.tablerGlyph(iconClass || KIND_ICONS[kind]);
        return cachedStyle(`place:${kind}:${glyph || ''}`, ({ size }) => {
            const fill = new ol.style.Fill({ color: kindColor(kind) });
            const stroke = new ol.style.Stroke({ color: '#ffffff', width: 2 });
            // Carré posé sur sa base : rayon = demi-diagonale, côté ≈ diamètre
            // du rond.
            const image = kind === KIND_BASE
                ? new ol.style.RegularShape({ points: 4, radius: Math.round((size + 2) * 1.35), angle: Math.PI / 4, fill, stroke })
                : new ol.style.Circle({ radius: size + 2, fill, stroke });
            return new ol.style.Style({
                image,
                text: glyph ? new ol.style.Text({
                    text: glyph,
                    font: `${Math.max(11, Math.round(size * 1.45))}px "tabler-icons"`,
                    fill: new ol.style.Fill({ color: '#ffffff' }),
                }) : undefined,
            });
        });
    }

    // Parking proposé (non posé) : rond blanc cerclé de la couleur des lieux,
    // pictogramme de cette même couleur — inverse du parking posé, plein.
    function parkingSuggestStyle() {
        const glyph = deps.tablerGlyph('ti-parking');
        return cachedStyle(`parkingSuggest:${glyph || ''}`, ({ size }) => {
            const color = kindColor(KIND_PLACE);
            return new ol.style.Style({
                image: new ol.style.Circle({
                    radius: size + 2,
                    fill: new ol.style.Fill({ color: '#ffffff' }),
                    stroke: new ol.style.Stroke({ color, width: 2 }),
                }),
                text: glyph ? new ol.style.Text({
                    text: glyph,
                    font: `${Math.max(11, Math.round(size * 1.45))}px "tabler-icons"`,
                    fill: new ol.style.Fill({ color }),
                }) : undefined,
            });
        });
    }

    // Ligne d'une journée au repos : couleur (aux couleurs des journées, celle
    // de la journée ; aux couleurs des modes ou des températures, celle du
    // trajet — `tone`, trailColorFor) et
    // épaisseur du trait, plus transparente ; pointillés, pleine, ou aucune
    // (null).
    function lineStyle(dayIndex = 0, tone = null) {
        const color = trailColorFor(stopStyle(), dayIndex, tone);
        return cachedStyle(`line:${color}`, (style) => {
            if (style.plan_line === 'none') return null;
            const width = style.trail_width;
            const dashed = style.plan_line === 'dashed';
            return new ol.style.Style({
                stroke: new ol.style.Stroke({
                    color: hexToRgba(color, PLAN_LINE_ALPHA * style.trail_opacity / 100),
                    width,
                    // Bouts ronds : ils allongeraient les tirets.
                    lineCap: dashed ? 'butt' : 'round',
                    lineJoin: 'round',
                    lineDash: dashed ? [2 * width, 2 * width] : undefined,
                }),
            });
        });
    }

    // Traces GPS importées, sous le plan.
    const trackStyle = new ol.style.Style({
        stroke: new ol.style.Stroke({ color: 'rgba(52, 58, 64, 0.45)', width: 2 }),
    });

    return {
        stopStyle, infoSettings, cardsSettings, cachedStyle, kindColor, dayIndexes, paintOfStop, featurePaint,
        currentStopLabels, haloStyle, featureIconClass, stopIconClass, pointStyle,
        featureEmphasisKinds, featureShowsMark, featureShowsFavorite, emphasisGrowth, emphasisBaseRadius,
        emphasisMarkStyles, emphasisHaloStyles, grownStyle,
        numberedStyleFor, numberedStyle, featureLabel,
        pileShadowStyle, fanStopStyle, fanLineStyle, fanCenterStyle,
        themePointRadius, themeNumberStyle, placeStyle, parkingSuggestStyle, lineStyle, trackStyle,
    };
}
