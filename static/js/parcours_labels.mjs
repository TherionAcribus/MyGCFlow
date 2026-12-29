// Libellés et formatage de la page Parcours — fonctions pures, sans état
// partagé : parcours_data.js leur passe ce qu'il faut (compte de photos,
// étape trouvée, journées, décalage UTC) au moment de l'appel.
import { t } from './notifications.js';
import {
    CONFIDENCE_ANCHORED,
    KIND_BASE,
    KIND_CACHE,
    KIND_PLACE,
    LOG_ORDER_REJECTED,
    LOG_ORDER_TRUSTED,
    REASON_BASE,
    REASON_GEO,
    REASON_INSERTED,
    REASON_INTRUDER,
    REASON_LATE_TYPE,
    REASON_LOG_ORDER,
    REASON_MANUAL,
    REASON_PARKING_RETURN,
    REASON_PHOTO,
    REASON_PINNED,
    REASON_TIME,
    REASON_TRACK,
    REASON_GPS,
    minutesToTime,
} from './parcours_reconstruct.mjs';
import {
    MATCH_GPS,
    MATCH_LOG,
    MATCH_MANUAL,
    MATCH_TRACK,
    photoClock,
} from './parcours_photos.mjs';
import {
    OFFSET_EVIDENCE,
    OFFSET_MANUAL,
    OFFSET_PHOTOS,
    localClockResolved,
} from './parcours_tracks.mjs';

export const KIND_ICONS = Object.freeze({
    find: 'ti-map-pin', lab: 'ti-flask', dnf: 'ti-mood-sad', [KIND_PLACE]: 'ti-flag', [KIND_BASE]: 'ti-home',
    // Point provisoire d'une géocache ajoutée à la main (formulaire de pose).
    [KIND_CACHE]: 'ti-map-pin',
});

export const CATEGORY_ICONS = Object.freeze({
    parking: 'ti-parking', station: 'ti-train', port: 'ti-anchor', airport: 'ti-plane-departure',
    meal: 'ti-tools-kitchen-2', viewpoint: 'ti-binoculars',
    lodging: 'ti-bed', supply: 'ti-bottle',
});

export function pageLocale() {
    return document.documentElement.lang || undefined;
}

// « AAAA-MM-JJ » → date civile affichée (sans fuseau : midi local évite tout
// glissement de jour).
export function formatDay(iso, options = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) {
    const [y, m, d] = String(iso).split('-').map(Number);
    if (!y || !m || !d) return String(iso);
    return new Date(y, m - 1, d, 12).toLocaleDateString(pageLocale(), options);
}

export function formatRange(start, end) {
    const short = { day: 'numeric', month: 'short', year: 'numeric' };
    return start === end ? formatDay(start, short) : `${formatDay(start, short)} → ${formatDay(end, short)}`;
}

export function formatKm(km) {
    const value = Math.max(0, Number(km) || 0);
    return t('${km} km', {
        km: value.toLocaleString(pageLocale(), { maximumFractionDigits: value < 10 ? 1 : 0 }),
    });
}

// Écart hors chemin affiché dans la ligne d'un trajet : en deçà, le raccord
// à la cache est la marche ordinaire d'une cache de forêt — du bruit.
export const OFFROAD_MIN_KM = 0.1;

// Distance hors chemin d'un trajet routé (raccords en ligne droite aux
// étapes) : en mètres arrondis à la dizaine sous le kilomètre.
export function formatOffRoad(km) {
    const value = Math.max(0, Number(km) || 0);
    if (value < 1) return t('${m} m', { m: Math.round(value * 100) * 10 });
    return formatKm(value);
}

export function stopsCountText(n) {
    return n > 1 ? t('${n} étapes', { n }) : t('${n} étape', { n });
}

export function travelModeLabel(mode) {
    switch (mode) {
        case 'bike': return t('à vélo');
        case 'car': return t('en voiture');
        case 'train': return t('en train');
        case 'ferry': return t('en ferry');
        case 'plane': return t('en avion');
        default: return t('à pied');
    }
}

export function suggestionName(item) {
    const range = formatRange(item.start, item.end);
    const name = item.place ? `${item.place}, ${range}` : range;
    return name.slice(0, 80);
}

export function categoryLabel(category) {
    switch (category) {
        case 'parking': return t('parking');
        case 'station': return t('gare');
        case 'port': return t('port');
        case 'airport': return t('aéroport');
        case 'meal': return t('repas');
        case 'viewpoint': return t('point de vue');
        case 'lodging': return t('hébergement');
        case 'supply': return t('ravitaillement');
        case 'custom': return '';
        default: return '';
    }
}

// Libellé d'option (majuscule) pour les sélecteurs de catégorie.
export function categoryOptionLabel(category) {
    switch (category) {
        case 'parking': return t('Parking');
        case 'station': return t('Gare');
        case 'port': return t('Port');
        case 'airport': return t('Aéroport');
        case 'meal': return t('Repas / pique-nique');
        case 'viewpoint': return t('Point de vue');
        case 'lodging': return t('Hébergement');
        case 'supply': return t('Ravitaillement / eau');
        case 'custom': return t('Personnalisée…');
        default: return t('Autre');
    }
}

// Classe d'icône d'une étape de lieu ou de base : la catégorie prime sur le
// type (« custom » utilise l'icône choisie, valide ou non).
export function stopCategoryIcon(stop) {
    if (!stop || (stop.kind !== KIND_PLACE && stop.kind !== KIND_BASE)) {
        return KIND_ICONS[stop?.kind] || KIND_ICONS.find;
    }
    if (stop.category === 'custom' && /^ti-[a-z0-9-]+$/.test(stop.icon || '')) return stop.icon;
    return CATEGORY_ICONS[stop.category] || KIND_ICONS[stop.kind];
}

export function stopLabel(stop) {
    if (stop.kind === 'lab') return stop.adventure ? `${stop.adventure} — ${stop.name || ''}` : (stop.name || stop.key);
    if (stop.kind === KIND_BASE) return stop.name || t('Base');
    if (stop.kind === KIND_PLACE) return stop.name || t('Lieu');
    return stop.name || stop.code || stop.key;
}

// Pourquoi l'étape est à cette place (parcours_reconstruct.mjs, REASON_*).
export function reasonLabel(reason) {
    switch (reason) {
        case REASON_TIME: return t('heure sûre');
        case REASON_LOG_ORDER: return t('ordre des logs');
        case REASON_LATE_TYPE: return t('souvent loguée après coup');
        case REASON_INTRUDER: return t('log tardif');
        case REASON_GEO: return t('géographie');
        case REASON_INSERTED: return t('au plus court');
        case REASON_PINNED: return t('heure épinglée');
        case REASON_MANUAL: return t('ordre manuel');
        case REASON_BASE: return t('base');
        case REASON_PARKING_RETURN: return t('retour à la voiture');
        case REASON_PHOTO: return t('heure d’une photo');
        case REASON_TRACK: return t('heure de la trace');
        case REASON_GPS: return t('heure du GPS');
        default: return '';
    }
}

// Page de la cache sur geocaching.com (coord.info redirige, comme dans les
// bulles des autres pages) — seulement pour un vrai code GC : ni Lab, ni
// lieu, ni base.
const GC_CODE_RE = /^GC[0-9A-Z]{1,8}$/i;
export function gcCacheUrl(stop) {
    if (!stop || stop.kind === 'lab' || stop.kind === KIND_PLACE || stop.kind === KIND_BASE) return null;
    const code = typeof stop.code === 'string' ? stop.code.trim() : '';
    return GC_CODE_RE.test(code) ? `https://coord.info/${encodeURIComponent(code.toUpperCase())}` : null;
}

// Lien vers la fiche de la cache, ouvert dans un nouvel onglet. `text` vide :
// lien-icône (libellé accessible porté par aria-label).
export function gcCacheLink(stop, { className = '', text = stop?.code || '', icon = '' } = {}) {
    const href = gcCacheUrl(stop);
    if (!href) return null;
    const link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = className;
    const label = t('Voir ${code} sur geocaching.com', { code: stop.code });
    link.title = label;
    if (icon) {
        const node = document.createElement('i');
        node.className = `ti ${icon}`;
        node.setAttribute('aria-hidden', 'true');
        link.append(node);
    }
    if (text) link.append(text);
    else link.setAttribute('aria-label', label);
    return link;
}

// Remplit `el` de la ligne de détail d'une étape (heure, puis stopDetail),
// le code GC devenant un lien vers la fiche. Pas dans un bouton : un lien
// n'y a pas sa place (la liste des étapes passe par ses actions).
export function fillStopDetail(el, stop, { photoCount = 0, time = '', linkClass = '' } = {}) {
    const parts = stopDetailParts(stop, photoCount);
    const link = gcCacheLink(stop, { className: linkClass });
    const nodes = [];
    if (time) nodes.push(time);
    for (const part of parts) nodes.push(link && part === stop.code ? link : part);
    el.replaceChildren();
    nodes.forEach((node, i) => {
        if (i) el.append(' · ');
        el.append(node);
    });
}

// `photoCount` : nombre de photos rattachées à l'étape (photoByStop du
// parcours ouvert — la fonction reste sans état).
export function stopDetail(stop, photoCount = 0) {
    return stopDetailParts(stop, photoCount).join(' · ');
}

function stopDetailParts(stop, photoCount = 0) {
    const parts = [];
    if (stop.code) parts.push(stop.code);
    if (stop.kind === 'dnf') parts.push(t('DNF'));
    else if (stop.returnOf) parts.push(t('retour à la voiture'));
    else if (stop.kind === KIND_PLACE) parts.push(categoryLabel(stop.category) || t('lieu'));
    else if (stop.kind === KIND_BASE) { const c = categoryLabel(stop.category); if (c) parts.push(c); }
    else if (stop.type) parts.push(stop.type);
    // Géocache ajoutée à la main (absente des données importées).
    if (stop.manual) parts.push(t('ajoutée à la main'));
    // Visitée sur le GPS, absente du My Finds (pas encore loguée en ligne,
    // ou My Finds pas réimporté) : étape provisoire.
    if (stop.gps) parts.push(t('lue sur le GPS'));
    // Position autre que celle publiée : corrigée sur geocaching.com ou
    // saisie dans « Caches sans position » (log_store.cache_position).
    if (stop.positionMoved) parts.push(t('position déplacée sur la carte'));
    else if (stop.posSource === 'corrected') parts.push(t('coordonnées corrigées'));
    else if (stop.posSource === 'manual') parts.push(t('position saisie'));
    if (stop.favorite) parts.push(t('PF donné'));
    // La provenance de l'heure (« ordre des logs », « géographie »…) ne figure
    // plus dans le détail — jargon interne redondant avec le « ≈ » des heures
    // estimées ; elle est expliquée dans le panneau d'ajustement, ligne Heure.
    if (stop.movedFrom) parts.push(t('déplacée du ${day}', { day: formatDay(stop.movedFrom, { day: 'numeric', month: 'short' }) }));
    if (photoCount) parts.push(photoCount === 1 ? t('1 photo') : t('${n} photos', { n: photoCount }));
    return parts;
}

// Total de PF et nombre de trouvailles lus sur la fiche par le favori
// « Mes logs » : valeurs du jour de la collecte (`factsAt`), jamais de
// celui du passage — la date le dit.
export function stopFacts(stop) {
    const parts = [];
    const number = (value) => value.toLocaleString(pageLocale());
    if (Number.isFinite(stop.favoritePoints)) {
        parts.push(stop.favoritePoints === 1 ? t('1 PF reçu') : t('${n} PF reçus', { n: number(stop.favoritePoints) }));
    }
    if (Number.isFinite(stop.foundCount)) {
        parts.push(stop.foundCount === 1 ? t('1 trouvaille') : t('${n} trouvailles', { n: number(stop.foundCount) }));
    }
    if (!parts.length) return '';
    const facts = parts.join(' · ');
    if (!stop.factsAt) return facts;
    const date = formatDay(stop.factsAt, { day: 'numeric', month: 'short', year: 'numeric' });
    return t('${facts} au ${date}', { facts, date });
}

// Heure d'arrivée : exacte pour une ancre, « ≈ » sinon.
export function stopTime(stop) {
    const time = minutesToTime(stop.arrivalMin);
    if (!time) return '';
    return stop.confidence === CONFIDENCE_ANCHORED ? time : `≈ ${time}`;
}

// Durée affichée « n min » sous l'heure, « X h YY » au-delà — conventions
// des lignes de trajet, dont legDurationText (parcours_stops_panel.mjs)
// délègue ici le formatage. Aucune borne : c'est l'appelant qui décide de
// la durée minimale affichable.
export function durationText(minutes) {
    const m = Math.round(minutes);
    if (m < 60) return t('${n} min', { n: m });
    return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

// Bornes de la journée : début = arrivée de la première étape, fin =
// départ de la dernière (arrivée + visite — un retour au parking ou à la
// base a une visite nulle : la fin est alors l'heure du retour, voulu).
// null quand les heures sont incalculables (journée sans étapes, ou
// arrivées non finies).
function dayStartEnd(day) {
    const stops = Array.isArray(day?.stops) ? day.stops : [];
    if (!stops.length) return null;
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (!Number.isFinite(first?.arrivalMin) || !Number.isFinite(last?.arrivalMin)) return null;
    const visit = Number.isFinite(last.visitMin) ? last.visitMin : 0;
    return { start: first.arrivalMin, end: last.arrivalMin + visit };
}

// Kilomètres parcourus par mode de trajet (le `mode` des legs, `straight`
// compris), triés du plus grand au plus petit, les modes sous 0,05 km
// ignorés. La répartition ne s'affiche que lorsqu'elle partage — un seul
// mode au-dessus du seuil (ou aucun) renvoie une liste vide.
export function dayModeKm(day) {
    const byMode = new Map();
    for (const leg of Array.isArray(day?.legs) ? day.legs : []) {
        if (!leg || !Number.isFinite(leg.km)) continue;
        const mode = typeof leg.mode === 'string' && leg.mode ? leg.mode : 'walk';
        byMode.set(mode, (byMode.get(mode) || 0) + leg.km);
    }
    const entries = [...byMode.entries()]
        .map(([mode, km]) => ({ mode, km }))
        .filter((entry) => entry.km >= 0.05)
        .sort((a, b) => b.km - a.km);
    return entries.length >= 2 ? entries : [];
}

// Parties de la ligne de bilan d'une journée, dans l'ordre d'affichage :
// { text } pour le texte, { mode, km, kmText } pour la répartition par
// mode — celle-ci se dessine en pictogrammes, qu'une chaîne ne saurait
// porter : le panneau assemble (parcours_stops_panel.mjs).
export function dayDiagnosticParts(day) {
    const parts = [];
    const span = dayStartEnd(day);
    if (span) {
        // Synthèse sans « ≈ » : les estimations des étapes restent visibles
        // journée dépliée — ne pas surcharger la ligne. La durée est masquée
        // quand elle est nulle, négative (heures qui reculent) ou incalculable.
        let times = `${minutesToTime(span.start)} → ${minutesToTime(span.end)}`;
        const duration = span.end - span.start;
        if (Number.isFinite(duration) && duration > 0) times += ` (${durationText(duration)})`;
        parts.push({ text: times });
    }
    const legs = Array.isArray(day?.legs) ? day.legs : [];
    const km = legs.reduce((total, leg) => total + leg.km, 0);
    parts.push({ text: t('${km} km', { km: km.toLocaleString(pageLocale(), { maximumFractionDigits: 1 }) }) });
    for (const entry of dayModeKm(day)) {
        parts.push({
            mode: entry.mode,
            km: entry.km,
            kmText: entry.km.toLocaleString(pageLocale(), { maximumFractionDigits: 1 }),
        });
    }
    const d = day.diagnostics;
    // Ordre manuel : le verdict sur l'ordre des logs ne décrit plus la journée.
    if (day.manual) {
        // rien
    } else if (d.logOrder === LOG_ORDER_TRUSTED) parts.push({ text: t('ordre de saisie des logs retenu') });
    else if (d.logOrder === LOG_ORDER_REJECTED) {
        parts.push({
            text: t('logs saisis dans le désordre (trajet ×${ratio}) : ordre géographique',
                { ratio: d.logRatio.toLocaleString(pageLocale(), { maximumFractionDigits: 1 }) }),
        });
    }
    if (d.anchors > 0) parts.push({ text: d.anchors === 1 ? t('1 heure sûre') : t('${n} heures sûres', { n: d.anchors }) });
    if (d.compressed) parts.push({ text: t('horaire comprimé') });
    if (d.clockBacktrack) parts.push({ text: t('ordre contraire aux heures sûres : l’heure recule') });
    return parts;
}

// Ligne de bilan d'une journée, en texte seul : début → fin (durée),
// distance, verdict sur l'ordre des logs, heures sûres, journée comprimée.
// La répartition par mode n'y figure pas (pictogrammes) : dayDiagnosticParts.
export function dayDiagnostic(day) {
    return dayDiagnosticParts(day)
        .filter((part) => part.text)
        .map((part) => part.text)
        .join(' · ');
}

export function formatOffset(minutes) {
    const sign = minutes < 0 ? '−' : '+';
    const abs = Math.abs(minutes);
    return `${sign}${Math.floor(abs / 60)} h ${String(abs % 60).padStart(2, '0')}`;
}

export function formatUtcOffset(minutes) {
    const sign = minutes < 0 ? '−' : '+';
    const abs = Math.abs(minutes);
    return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

export function offsetSourceLabel(source) {
    switch (source) {
        case OFFSET_MANUAL: return t('réglé à la main');
        case OFFSET_PHOTOS: return t('déduit des photos');
        case OFFSET_EVIDENCE: return t('déduit des Labs et photos situés sur la trace');
        default: return t('fuseau de cet ordinateur');
    }
}

// Plage locale d'une trace, pour l'affichage : décalage uniforme (minutes)
// ou résolution par journée — chaque bout à l'heure de sa journée.
export function trackRange(track, utcOffsetMinutes) {
    const start = Date.parse(track.start || '') / 1000;
    const end = Date.parse(track.end || '') / 1000;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return '';
    const a = localClockResolved(start, utcOffsetMinutes);
    const b = localClockResolved(end, utcOffsetMinutes);
    const day = formatDay(a.date, { weekday: 'short', day: 'numeric', month: 'short' });
    return a.date === b.date
        ? `${day} ${minutesToTime(a.minutes)} → ${minutesToTime(b.minutes)}`
        : `${day} ${minutesToTime(a.minutes)} → ${formatDay(b.date, { day: 'numeric', month: 'short' })} ${minutesToTime(b.minutes)}`;
}

// Libellé du rattachement d'une photo ; `stop` est l'étape trouvée par
// l'appelant (stopByKey), null si la clé ne désigne plus rien.
export function matchLabel(match, stop) {
    if (!match?.key) return t('non rattachée');
    const name = stop ? stopLabel(stop) : match.key;
    if (match.source === MATCH_MANUAL) return t('${name} (à la main)', { name });
    if (match.source === MATCH_GPS) return t('${name} (position)', { name });
    if (match.source === MATCH_TRACK) return t('${name} (trace)', { name });
    if (match.source === MATCH_LOG) return t('${name} (log geocaching.com)', { name });
    return t('${name} (heure)', { name });
}

// Décalage photo ↔ étape pour l'outil de calibration du fuseau : null tant
// que l'étape n'est pas une heure sûre autre qu'une heure de photo. `days`
// = ordered.days (l'étape cherche sa journée parmi elles).
export function calibrationOffset(photo, stop, days) {
    if (!stop || stop.confidence !== CONFIDENCE_ANCHORED || stop.reason === REASON_PHOTO) return null;
    const raw = photoClock(photo);
    const day = (days || []).find((d) => d.stops.includes(stop))?.date;
    if (!raw || !day) return null;
    const dayShift = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${raw.date}T00:00:00Z`)) / 60000);
    return Math.round(stop.arrivalMin - raw.minutes + dayShift);
}

// Résumé des fichiers refusés à l'envoi, groupés par cause.
export function refuseSummary(refused) {
    const byMessage = new Map();
    for (const { name, message } of refused) {
        if (!byMessage.has(message)) byMessage.set(message, []);
        byMessage.get(message).push(name);
    }
    const lines = [];
    for (const [message, names] of byMessage) {
        const shown = names.slice(0, 3).join(', ');
        const more = names.length > 3 ? t(' et ${n} autres', { n: names.length - 3 }) : '';
        lines.push(`${shown}${more} : ${message}`);
    }
    return lines.join('\n');
}
