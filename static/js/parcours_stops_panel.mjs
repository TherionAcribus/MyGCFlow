// Liste des étapes du parcours ouvert (onglet Données) : une journée par
// section pliable, lignes réordonnables (flèches et glisser-déposer), ligne
// de trajet entre deux étapes (mode effectif, choix du mode de ce segment),
// panneau d'ajustement de l'étape (heure épinglée, durée, journée,
// exclusion ; pour un lieu : nom, type, rôle, catégorie, déplacement,
// suppression) et parkings suggérés.
//
// L'état du parcours ouvert arrive par `getState()` ; l'état du panneau
// (étape ouverte, journées repliées, glisser-déposer) est interne. Toutes les
// écritures (ajustements, lieux) et ce qui touche la carte ou le style sont
// injectés — pas d'import de parcours_data.js.
import { t } from './notifications.js';
import {
    categoryOptionLabel,
    dayDiagnostic,
    formatDay,
    formatKm,
    reasonLabel,
    stopCategoryIcon,
    stopDetail,
    stopLabel,
    stopTime,
    stopsCountText,
} from './parcours_labels.mjs';
import {
    CONFIDENCE_ANCHORED,
    CONFIDENCE_GEO,
    KIND_BASE,
    KIND_CACHE,
    KIND_PLACE,
    REASON_PINNED,
    RECONSTRUCT_DEFAULTS,
    forcedLegMode,
    isCountedStop,
    isDerivedStop,
    legModeFor,
    legOverrideKey,
    minutesToTime,
    visitMinutes,
} from './parcours_reconstruct.mjs';
import { pathLengthKm, travelModeOf } from './parcours_timeline.mjs';
import { MANUAL_CACHE_TYPES } from './parcours_place_form.mjs';
import { groundDistanceKm } from './travel_trail.mjs';
import { suggestParkings } from './parcours_parkings.mjs';
import { dayColor, paintTextColor, trailColorFor } from './parcours_style.mjs';

const el = (id) => document.getElementById(id);

// Repère ce qui avait le focus avant la reconstruction de la liste : la
// ligne (étape ou panneau d'ajustement) et le contrôle qui le portait —
// après « Monter », le bouton de l'étape déplacée le récupère.
const FOCUSABLE_CLASSES = [
    'parcours-stop-up', 'parcours-stop-down', 'parcours-stop-text', 'parcours-stop-restore',
    'parcours-edit-time', 'parcours-edit-pin', 'parcours-edit-unpin', 'parcours-edit-visit',
    'parcours-edit-day', 'parcours-edit-exclude', 'parcours-edit-delete-place',
    'parcours-edit-place-name', 'parcours-edit-place-rename', 'parcours-edit-place-kind',
    'parcours-edit-place-day', 'parcours-edit-place-role', 'parcours-edit-place-move', 'parcours-edit-locate',
    'parcours-edit-place-category',
];

// Pictogramme d'un mode de trajet (mêmes glyphes que la tête de lecture).
const LEG_ICONS = Object.freeze({ walk: 'ti-walk', bike: 'ti-bike', car: 'ti-car', plane: 'ti-plane', straight: 'ti-plane' });
// Choix proposés pour un trajet : '' = automatique.
const LEG_CHOICES = Object.freeze(['', 'walk', 'bike', 'car', 'straight']);

function legModeLabel(mode) {
    switch (mode) {
        case 'bike': return t('à vélo');
        case 'car': return t('en voiture');
        case 'plane': return t('en avion');
        case 'straight': return t('en ligne droite');
        default: return t('à pied');
    }
}

function legDurationText(minutes) {
    const m = Math.max(1, Math.round(minutes));
    if (m < 60) return t('${n} min', { n: m });
    return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}

// deps : { getState, button, pruneHoverRows, updateUndoButtons,
//          setHoveredStop, saveOverrides, createPlace, updatePlace,
//          deletePlace, adjustmentsLocked, reorderDay, moveStop,
//          moveStopToDay, resetDayOrder, overrideOf, placeOf, pinnedTimeOf,
//          pinStopTime, excludeStop, startPlaceMove, buildIconPicker,
//          stopStyle, dayIndexes, paintOfStop, currentStopLabels,
//          placeCategories, customIcons, getMap, showDataTab, legPathOf }
// getState() → { status, ordered, inputs, counts, logsAvailable, photoByStop,
//                routes, collectUnread }
export function createStopsPanel(deps) {
    const s = () => deps.getState() || {};
    const button = deps.button;

    let editKey = null;            // étape dont le panneau d'ajustement est ouvert
    let editLegKey = null;         // trajet dont le choix du mode est ouvert (« from>to »)
    let collapsedDays = new Set(); // journées repliées dans la liste (dates ISO)
    let playingKey = null;         // étape en cours pendant la lecture
    let filterText = '';           // recherche dans la liste (nom, code GC)
    let filterReview = false;      // « à vérifier » : heure déduite de la géo
    let searchBound = false;
    let searchTimer = null;

    // Glisser-déposer par Pointer Events depuis la poignée de la ligne :
    // un seul chemin pour souris, tactile et stylet (le drag & drop HTML5 ne
    // fonctionne pas au tactile). La poignée porte `touch-action: none` pour
    // que le geste ne soit pas avalé par le défilement de la liste ; le reste
    // de la ligne reste scrollable et le clavier garde les flèches.
    let drag = null;          // { key, date, pointerId, startX, startY, moved }
    let dropMark = null;      // { kind: 'row', row, after } | { kind: 'day', section }
    let scrollParent = null;  // ancêtre défilant, pour l'auto-défilement
    let dndBound = false;

    function hasAdjustments() {
        return (s().inputs?.overrides?.length || 0) > 0;
    }

    function focusMarkerOf(el) {
        // Ligne de trajet : le focus revient sur son bouton (le choix du mode
        // se referme après un clic).
        const legRow = el?.closest?.('[data-leg-key]');
        if (legRow) return { leg: legRow.dataset.legKey };
        const row = el?.closest?.('[data-stop-key], [data-edit-key]');
        if (!row) return null;
        const key = row.dataset.stopKey || row.dataset.editKey;
        const cls = FOCUSABLE_CLASSES.find((c) => el.classList.contains(c));
        return cls ? { key, cls } : null;
    }

    // Recherche dans la liste : sous-chaîne sur le nom, le code GC, la clé
    // ou l'adventure d'une Lab, casse et accents ignorés (« belvedere »
    // trouve « Belvédère »).
    function normalized(text) {
        return (text || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    }

    function stopMatches(stop, needle) {
        return [stop.name, stop.code, stop.key, stop.adventure].some(
            (field) => normalized(field).includes(needle));
    }

    // « À vérifier » : heure purement déduite de la géographie — prédicat
    // du filtre du même nom et du compteur porté par son bouton.
    const isReviewStop = (stop) => stop.confidence === CONFIDENCE_GEO;

    // Compteur du bouton « à vérifier » : les étapes que le filtre
    // montrerait (hors recherche texte et hors exclues), affiché même
    // quand le filtre est inactif ; masqué à zéro.
    function updateReviewCount() {
        const count = el('parcoursStopsReview')?.querySelector('.parcours-review-count');
        if (!count) return;
        const days = s().ordered?.days || [];
        const n = days.reduce((total, day) => total + day.stops.filter(isReviewStop).length, 0);
        count.textContent = n > 0 ? String(n) : '';
        count.hidden = n === 0;
    }

    // Champ lié une fois : la frappe est débouncée, reconstruire toute la
    // liste à chaque touche serait lourd sur un long séjour. Le bouton « à
    // vérifier » vit dans le même input-group et n'est lié qu'ici aussi.
    function bindSearch() {
        if (searchBound) return;
        const input = el('parcoursStopsSearch');
        if (!input) return;
        searchBound = true;
        input.addEventListener('input', () => {
            clearTimeout(searchTimer);
            searchTimer = setTimeout(() => {
                filterText = input.value.trim();
                render();
            }, 150);
        });
        // « Étapes à vérifier » : ne garde que celles dont l'heure est
        // purement déduite de la géographie (CONFIDENCE_GEO). Se combine
        // avec la recherche.
        const review = el('parcoursStopsReview');
        review?.addEventListener('click', () => {
            filterReview = !filterReview;
            review.setAttribute('aria-pressed', String(filterReview));
            review.classList.toggle('active', filterReview);
            render();
        });
        // Mode des trajets courts du parcours : à pied ou à vélo (`soft_mode`,
        // enregistré dans le parcours puis reconstruit par parcours_data.js).
        for (const button of document.querySelectorAll('#parcoursSoftMode [data-soft-mode]')) {
            button.addEventListener('click', () => deps.saveSoftMode?.(button.dataset.softMode));
        }
    }

    // Boutons « À pied » / « À vélo » : reflètent le mode doux du parcours
    // ouvert (celui de la reconstruction).
    function syncSoftMode() {
        const mode = s().ordered?.softMode || s().inputs?.parcours?.soft_mode || 'walk';
        for (const button of document.querySelectorAll('#parcoursSoftMode [data-soft-mode]')) {
            const active = button.dataset.softMode === mode;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        }
    }

    function render(errorMessage = '') {
        const { status, ordered, counts, logsAvailable } = s();
        const box = el('parcoursStops');
        const summary = el('parcoursSummary');
        const tools = el('parcoursStopsTools');
        if (!box) return;
        bindDrag(box);
        bindSearch();
        updateReviewCount();
        syncSoftMode();
        if (tools) tools.hidden = !ordered;
        if (status === 'loading') {
            if (summary) summary.textContent = t('Chargement…');
            box.replaceChildren();
            return;
        }
        if (!ordered) {
            if (summary) {
                summary.textContent = status === 'error'
                    ? (errorMessage || t('Impossible de charger les étapes'))
                    : t('Ouvrez ou créez un parcours pour voir ses étapes.');
            }
            box.replaceChildren();
            return;
        }
        const needle = normalized(filterText);
        // Vue filtrée : recherche texte ET/OU « à vérifier » (heure déduite
        // de la géographie seule). Le prédicat combiné sert au comptage
        // comme au filtrage des journées.
        const filtered = !!needle || filterReview;
        const predicate = filtered
            ? (stop) => (!filterReview || isReviewStop(stop))
                && (!needle || stopMatches(stop, needle))
            : null;
        if (summary) {
            if (filtered) {
                const matched = ordered.days.reduce(
                    (n, day) => n + day.stops.filter(predicate).length, 0);
                summary.textContent = t('${k} étapes sur ${n}', { k: matched, n: ordered.stopCount });
            } else {
                const parts = [t('${n} étapes', { n: ordered.stopCount }), t('${n} jours', { n: ordered.days.length })];
                if (counts?.missing_position) parts.push(t('${n} sans position', { n: counts.missing_position }));
                // État d'enrichissement du parcours ouvert, suffixé au
                // résumé : photos et traces posées, itinéraires calculés,
                // caches jamais relues (collecte geocaching.com).
                const inputs = s().inputs || {};
                if (inputs.photos?.length > 0) parts.push(t('${n} photos', { n: inputs.photos.length }));
                if (inputs.tracks?.length > 0) parts.push(t('${n} traces', { n: inputs.tracks.length }));
                const routes = s().routes;
                if (routes && routes.total > 0) {
                    parts.push(t('itinéraires ${done}/${total}', { done: routes.done, total: routes.total }));
                }
                if (s().collectUnread > 0) parts.push(t('${n} jamais relues', { n: s().collectUnread }));
                summary.textContent = parts.join(' · ');
            }
        }
        // Le bouton vit dans le menu « ⋯ » : c'est son <li> qu'on masque.
        const resetItem = el('parcoursResetAdjustmentsItem');
        if (resetItem) resetItem.hidden = !hasAdjustments();
        const note = el('parcoursOrderNote');
        if (note) {
            note.textContent = logsAvailable
                ? t('Ordre et heures reconstruits d’après l’ordre de saisie de vos logs, l’heure de vos Labs et la géographie. « ≈ » : heure estimée.')
                : t('Sans identifiants de logs, l’ordre vient de vos Labs et de la géographie : réimportez votre fichier My Finds pour en profiter. « ≈ » : heure estimée.');
        }
        const focus = box.contains(document.activeElement) ? focusMarkerOf(document.activeElement) : null;
        box.replaceChildren(...ordered.days.map((day) => renderDay(day, predicate)).filter(Boolean));
        if (filtered && box.children.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'small text-muted';
            empty.textContent = (filterReview && !needle)
                ? t('Aucune étape à vérifier.')
                : t('Aucune étape ne correspond à « ${q} ».', { q: filterText });
            box.append(empty);
        }
        deps.pruneHoverRows();
        if (focus?.leg) {
            box.querySelector(`[data-leg-key="${CSS.escape(focus.leg)}"] .parcours-leg-toggle`)?.focus();
        } else if (focus) {
            const node = box.querySelector(
                `[data-stop-key="${focus.key}"] .${focus.cls}, [data-edit-key="${focus.key}"] .${focus.cls}`)
                || box.querySelector(`[data-stop-key="${focus.key}"] .parcours-stop-text`);
            node?.focus();
        }
        updateCollapseAll();
        deps.updateUndoButtons();
    }

    // « Tout plier / Tout déplier » : libellé et état selon les journées repliées.
    function updateCollapseAll() {
        const btn = el('btnParcoursCollapseDays');
        if (!btn) return;
        const days = s().ordered?.days || [];
        const allCollapsed = days.length > 0 && days.every((d) => collapsedDays.has(d.date));
        btn.querySelector('span').textContent = allCollapsed ? t('Tout déplier') : t('Tout plier');
    }

    // Déplie la journée qui contient l'étape — sinon son panneau d'ajustement
    // s'ouvrirait sur une ligne masquée.
    function expandDayOf(key) {
        const day = s().ordered?.days.find((d) => d.stops.some((stop) => stop.key === key));
        if (day) collapsedDays.delete(day.date);
    }

    function renderDay(day, predicate = null) {
        const filtered = !!predicate;
        const stops = predicate ? day.stops.filter(predicate) : day.stops;
        const excluded = predicate ? day.excluded.filter(predicate) : day.excluded;
        // Vue filtrée : une journée sans résultat disparaît ; les autres sont
        // dépliées (le repli est un état de la lecture sans filtre) et le
        // réordonnancement est masqué — monter, descendre ou glisser une
        // étape n'aurait pas de sens dans une liste tronquée.
        if (filtered && stops.length === 0 && excluded.length === 0) return null;
        const section = document.createElement('section');
        const collapsed = collapsedDays.has(day.date) && !filtered;
        section.className = 'parcours-day mb-3';
        if (collapsed) section.classList.add('is-collapsed');
        section.dataset.date = day.date;
        const header = document.createElement('div');
        header.className = 'd-flex align-items-center gap-2 flex-wrap';
        const body = document.createElement('div');
        body.id = `parcoursDay-${day.date}`;
        body.className = 'parcours-day-body';
        body.hidden = collapsed;
        const toggle = button('btn btn-link btn-sm p-0 parcours-day-toggle', 'ti-chevron-down',
            collapsed ? t('Déplier la journée') : t('Replier la journée'));
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.setAttribute('aria-controls', body.id);
        toggle.hidden = filtered;
        toggle.addEventListener('click', () => {
            // Bascule en place, sans reconstruire la liste : le focus et les
            // poignées de glisser-déposer restent tels quels.
            const open = collapsedDays.delete(day.date);
            if (!open) collapsedDays.add(day.date);
            section.classList.toggle('is-collapsed', !open);
            body.hidden = !open;
            toggle.setAttribute('aria-expanded', String(open));
            toggle.setAttribute('aria-label', open ? t('Replier la journée') : t('Déplier la journée'));
            toggle.title = toggle.getAttribute('aria-label');
            updateCollapseAll();
        });
        const title = document.createElement('h6');
        title.className = 'parcours-day-title mb-0';
        // Majuscule au premier mot seulement (« Samedi 12 juillet 2025 ») :
        // `text-transform: capitalize` en mettait une au mois.
        const dayText = formatDay(day.date);
        title.textContent = dayText.charAt(0).toLocaleUpperCase() + dayText.slice(1);
        // Couleur de la journée, quand les étapes ou le trait la prennent.
        const { color_by: colorBy, trail_color_by: trailBy } = deps.stopStyle();
        if (colorBy === 'day' || trailBy === 'day') {
            const dot = document.createElement('span');
            dot.className = 'parcours-day-dot';
            dot.setAttribute('aria-hidden', 'true');
            dot.style.backgroundColor = dayColor(deps.dayIndexes().byDate.get(day.date) ?? 0, deps.stopStyle().day_palette);
            title.prepend(dot);
        }
        // Le nombre d'étapes reste lisible quand la journée est repliée.
        const count = document.createElement('span');
        count.className = 'small text-muted parcours-day-count';
        count.textContent = stopsCountText(filtered ? stops.length : day.stops.length);
        header.append(toggle, title, count);
        if (deps.playFromDay && day.stops.length > 0) {
            const play = button('btn btn-link btn-sm p-0 parcours-day-play', 'ti-player-play',
                t('Lire depuis cette journée'));
            play.addEventListener('click', () => deps.playFromDay(day));
            header.append(play);
        }
        if (day.manual) {
            const badge = document.createElement('span');
            badge.className = 'badge bg-azure-lt parcours-day-manual';
            badge.textContent = t('ordre manuel');
            const auto = button('btn btn-link btn-sm p-0 parcours-day-auto', 'ti-arrow-back-up',
                t('Revenir à l’ordre automatique'), { text: t('Ordre automatique') });
            auto.addEventListener('click', () => deps.resetDayOrder(day));
            header.append(badge, auto);
        }
        section.append(header, body);
        if (!filtered && day.stops.length > 0) {
            const diagnostic = document.createElement('div');
            diagnostic.className = 'small text-muted mb-1 parcours-day-diagnostic';
            diagnostic.textContent = dayDiagnostic(day);
            body.append(diagnostic);
            const parkings = dayParkings().get(day.date);
            if (parkings) body.append(renderDayParkings(day, parkings));
        } else if (!filtered) {
            const empty = document.createElement('div');
            empty.className = 'small text-muted';
            empty.textContent = t('Aucune étape ce jour-là');
            body.append(empty);
        }
        if (stops.length > 0 || excluded.length > 0) {
            const list = document.createElement('ol');
            list.className = 'list-unstyled mb-0 parcours-stop-list';
            const movable = filtered ? [] : day.stops.filter((stop) => !isDerivedStop(stop));
            stops.forEach((stop, i) => {
                list.append(...renderStopRow(stop, day, movable));
                // Trajet vers l'étape suivante — seulement hors filtre, où
                // deux lignes voisines sont deux étapes consécutives.
                if (!filtered && i + 1 < stops.length) list.append(renderLegRow(day, stop, stops[i + 1]));
            });
            for (const stop of excluded) list.append(...renderExcludedRow(stop));
            body.append(list);
        }
        return section;
    }

    // Écouteurs du glisser-déposer, délégués à la liste : elle est
    // reconstruite à chaque geste, mais l'élément conteneur survit.
    function bindDrag(box) {
        if (dndBound) return;
        dndBound = true;
        box.addEventListener('pointerdown', onDragStart);
        box.addEventListener('pointermove', onDragMove);
        box.addEventListener('pointerup', onDragEnd);
        box.addEventListener('pointercancel', cancelDrag);
    }

    function onDragStart(event) {
        const grip = event.target.closest?.('.parcours-stop-grip');
        const row = grip?.closest('.parcours-stop');
        const section = row?.closest('.parcours-day');
        if (!row || !section) return;
        event.preventDefault(); // souris : pas de sélection de texte
        drag = {
            key: row.dataset.stopKey,
            date: section.dataset.date,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            moved: false,
        };
        try {
            grip.setPointerCapture(event.pointerId);
        } catch { /* pointeur déjà inactif : le drag suit quand même */ }
        // Ancêtre défilant de la liste, pour l'auto-défilement en bordure.
        scrollParent = null;
        let node = el('parcoursStops')?.parentElement;
        while (node) {
            if (node.scrollHeight > node.clientHeight
                && /(auto|scroll)/.test(getComputedStyle(node).overflowY)) {
                scrollParent = node;
                break;
            }
            node = node.parentElement;
        }
    }

    function onDragMove(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        if (!drag.moved
            && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) {
            return;
        }
        if (!drag.moved) {
            drag.moved = true;
            const box = el('parcoursStops');
            box?.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(drag.key)}"]`)
                ?.classList.add('is-dragging');
        }
        event.preventDefault();
        clearDropMark();
        const box = el('parcoursStops');
        const under = document.elementFromPoint(event.clientX, event.clientY);
        let row = under?.closest?.('.parcours-stop');
        let legAfter = null;
        // Ligne de trajet entre deux étapes : l'insertion se fait entre
        // elles — au-dessus de l'arrivée, ou sous le départ si l'arrivée ne
        // se déplace pas (base).
        const legRow = row ? null : under?.closest?.('.parcours-leg');
        if (legRow && box?.contains(legRow)) {
            const rowOf = (key) => box.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(key)}"]`);
            const to = rowOf(legRow.dataset.toKey);
            const from = rowOf(legRow.dataset.fromKey);
            if (to?.querySelector('.parcours-stop-grip') && to.dataset.stopKey !== drag.key) {
                row = to;
                legAfter = false;
            } else if (from?.querySelector('.parcours-stop-grip')) {
                row = from;
                legAfter = true;
            }
        }
        // Une ligne déplaçable (poignée présente) reçoit l'insertion ;
        // lignes exclues/base et vide → la journée entière (dépôt en fin).
        if (row && box?.contains(row) && row.querySelector('.parcours-stop-grip')
            && row.dataset.stopKey !== drag.key) {
            const rect = row.getBoundingClientRect();
            const after = legAfter ?? event.clientY > rect.top + rect.height / 2;
            dropMark = { kind: 'row', row, after };
            row.classList.add(after ? 'is-drop-below' : 'is-drop-above');
        } else {
            const section = under?.closest?.('.parcours-day');
            if (section && box?.contains(section)) {
                dropMark = { kind: 'day', section };
                section.classList.add('is-drop-target');
            }
        }
        // Auto-défilement en approchant les bords de la liste.
        if (scrollParent) {
            const rect = scrollParent.getBoundingClientRect();
            if (event.clientY < rect.top + 40) scrollParent.scrollTop -= 12;
            else if (event.clientY > rect.bottom - 40) scrollParent.scrollTop += 12;
        }
    }

    function onDragEnd(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const { key, date, moved } = drag;
        const mark = dropMark;
        cancelDrag();
        if (!moved || !mark) return;
        const days = s().ordered?.days || [];
        if (mark.kind === 'day') {
            // Déposé sur la journée (jour vide ou creux de la liste) : l'étape
            // la rejoint à la fin ; sur sa propre journée, elle finit en
            // dernier. La journée de dépôt se déplie pour montrer le résultat.
            const day = days.find((d) => d.date === mark.section.dataset.date);
            if (!day) return;
            collapsedDays.delete(day.date);
            if (day.date === date) {
                const keys = day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => stop.key);
                keys.push(...keys.splice(keys.indexOf(key), 1));
                deps.reorderDay(keys);
            } else {
                deps.moveStopToDay(day, key, Number.MAX_SAFE_INTEGER);
            }
            return;
        }
        const section = mark.row.closest('.parcours-day');
        const day = days.find((d) => d.date === section?.dataset.date);
        const target = mark.row.dataset.stopKey;
        if (!day || !target) return;
        // Rang de dépôt parmi les étapes classables : lâchée sur une étape
        // dérivée (passage de base, retour au parking), l'étape prend la
        // place de la première étape classable qui la suit.
        const at = day.stops.findIndex((stop) => stop.key === target);
        if (at < 0) return;
        const targetStop = day.stops[at];
        const before = (keys) => day.stops.slice(0, at).filter((stop) => !isDerivedStop(stop) && keys(stop)).length;
        const offset = isDerivedStop(targetStop) ? 0 : (mark.after ? 1 : 0);
        if (day.date === date) {
            const keys = day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => stop.key)
                .filter((k) => k !== key);
            keys.splice(before((stop) => stop.key !== key) + offset, 0, key);
            deps.reorderDay(keys);
        } else {
            // Autre journée : insérée au rang où elle est lâchée.
            deps.moveStopToDay(day, key, before(() => true) + offset);
        }
    }

    function cancelDrag() {
        clearDropMark();
        el('parcoursStops')?.querySelector('.parcours-stop.is-dragging')
            ?.classList.remove('is-dragging');
        drag = null;
        scrollParent = null;
    }

    function clearDropMark() {
        if (!dropMark) return;
        if (dropMark.kind === 'row') dropMark.row.classList.remove('is-drop-above', 'is-drop-below');
        else dropMark.section.classList.remove('is-drop-target');
        dropMark = null;
    }

    // Parkings connus des caches de chaque journée (lot 14, parcours_parkings.mjs),
    // recalculés quand la reconstruction ou les lieux changent.
    let parkingMemo = { ordered: null, places: null, parkings: null, byDate: new Map() };

    function dayParkings() {
        const { ordered, inputs } = s();
        const places = inputs?.places || null;
        const parkings = inputs?.parkings || null;
        if (parkingMemo.ordered !== ordered || parkingMemo.places !== places || parkingMemo.parkings !== parkings) {
            parkingMemo = { ordered, places, parkings, byDate: suggestParkings(ordered?.days, parkings, places) };
        }
        return parkingMemo.byDate;
    }

    // Bloc replié sous le bilan de la journée : un parking par ligne, avec les
    // caches qui le citent ; « Créer le lieu » pose un lieu de catégorie
    // parking à cette journée, sans heure (la reconstruction le place).
    const openParkingDays = new Set();

    function renderDayParkings(day, parkings) {
        const box = document.createElement('details');
        box.className = 'parcours-day-parkings small mb-1';
        box.open = openParkingDays.has(day.date);
        box.addEventListener('toggle', () => {
            if (box.open) openParkingDays.add(day.date);
            else openParkingDays.delete(day.date);
        });
        const summary = document.createElement('summary');
        summary.className = 'text-muted';
        const icon = document.createElement('i');
        icon.className = 'ti ti-parking me-1';
        icon.setAttribute('aria-hidden', 'true');
        summary.append(icon, parkings.length === 1 ? t('1 parking connu pour cette journée')
            : t('${n} parkings connus pour cette journée', { n: parkings.length }));
        const list = document.createElement('ul');
        list.className = 'list-unstyled mb-0 mt-1';
        for (const parking of parkings) {
            const item = document.createElement('li');
            item.className = 'parcours-parking d-flex align-items-center gap-2 py-1';
            const text = document.createElement('span');
            text.className = 'flex-grow-1';
            const caches = parking.codes.map((code) => {
                const stop = day.stops.find((s) => s.code === code);
                return stop ? stopLabel(stop) : code;
            }).join(', ');
            const name = parking.name || t('Parking');
            const forCaches = t('pour ${caches}', { caches });
            text.textContent = `${name} · ${forCaches}`;
            const create = button('btn btn-sm btn-outline-primary py-0 parcours-parking-create', 'ti-map-pin-plus',
                t('Créer ce lieu'), { text: t('Créer ce lieu') });
            create.disabled = deps.adjustmentsLocked();
            create.addEventListener('click', async () => {
                create.disabled = true;
                const ok = await deps.createPlace({
                    kind: KIND_PLACE,
                    name: name.slice(0, 80),
                    lat: parking.lat,
                    lon: parking.lon,
                    date: day.date,
                    time: null,
                    category: 'parking',
                });
                if (!ok) create.disabled = false;
            });
            item.append(text, create);
            list.append(item);
        }
        box.append(summary, list);
        return box;
    }

    function renderStopRow(stop, day, movable) {
        const item = document.createElement('li');
        item.className = 'parcours-stop d-flex align-items-start gap-2 py-1';
        item.dataset.stopKey = stop.key;
        if (stop.key === playingKey) item.classList.add('is-playing');
        // Panneau d'ajustement ouvert : ses actions restent affichées.
        if (stop.key === editKey) item.classList.add('is-editing');
        item.dataset.kind = stop.kind;
        item.dataset.confidence = stop.confidence;
        item.dataset.reason = stop.reason;
        if (stop.posSource) item.dataset.posSource = stop.posSource;
        if (stop.placeId != null) item.dataset.placeId = stop.placeId;
        // Survol ou focus clavier : le point correspondant du plan s'entoure
        // d'un halo (lien liste ↔ carte).
        item.addEventListener('mouseenter', () => deps.setHoveredStop(stop));
        item.addEventListener('mouseleave', () => deps.setHoveredStop(null));
        item.addEventListener('focusin', () => deps.setHoveredStop(stop));
        item.addEventListener('focusout', (event) => {
            if (!item.contains(event.relatedTarget)) deps.setHoveredStop(null);
        });
        const time = document.createElement('span');
        time.className = 'parcours-stop-time small mt-1';
        time.classList.toggle('text-muted', stop.confidence !== CONFIDENCE_ANCHORED);
        time.textContent = stopTime(stop);
        // Heure épinglée : une épingle discrète suit l'heure — son titre
        // rappelle pourquoi elle est exacte (pas de « ≈ »).
        let pinMark = null;
        if (deps.pinnedTimeOf(stop)) {
            pinMark = document.createElement('span');
            pinMark.className = 'parcours-stop-pin ms-1 mt-1 small text-muted';
            pinMark.title = reasonLabel(REASON_PINNED);
            const pinIcon = document.createElement('i');
            pinIcon.className = 'ti ti-pin';
            pinIcon.setAttribute('aria-hidden', 'true');
            pinMark.append(pinIcon);
        }
        const badge = document.createElement('span');
        badge.className = 'parcours-stop-index';
        // Même peinture que le plan ; creuse : fond blanc cerclé de la couleur.
        const paint = deps.paintOfStop(stop);
        badge.style.backgroundColor = paint.hollow ? '#ffffff' : paint.fill;
        badge.style.color = paintTextColor(paint);
        if (paint.hollow) badge.style.boxShadow = `inset 0 0 0 2px ${paint.fill}`;
        if (Number.isFinite(stop.index)) {
            // Même numéro que le plan ; sans numéros sur la carte, la liste
            // garde le rang sur tout le parcours.
            badge.textContent = deps.currentStopLabels().get(stop.key) || String(stop.index);
        } else {
            const icon = document.createElement('i');
            icon.className = `ti ${stopCategoryIcon(stop)}`;
            icon.setAttribute('aria-hidden', 'true');
            badge.append(icon);
        }
        const icon = document.createElement('i');
        icon.className = `ti ${stopCategoryIcon(stop)} text-muted mt-1`;
        icon.setAttribute('aria-hidden', 'true');
        // Le texte ouvre le panneau d'ajustement de l'étape.
        const text = document.createElement('button');
        text.type = 'button';
        text.className = 'btn btn-link p-0 text-start flex-grow-1 min-w-0 parcours-stop-text';
        text.setAttribute('aria-expanded', String(editKey === stop.key));
        const name = document.createElement('div');
        name.className = 'text-truncate';
        name.textContent = stopLabel(stop);
        const detail = document.createElement('div');
        detail.className = 'small text-muted';
        detail.textContent = stopDetail(stop, s().photoByStop?.get(stop.key)?.length || 0);
        text.append(name, detail);
        text.addEventListener('click', () => {
            editKey = editKey === stop.key ? null : stop.key;
            render();
        });
        // Ses photos sous le texte (hors du bouton : un bouton n'en contient
        // pas d'autre) — un clic ouvre la photo dans l'onglet Photos.
        const photos = deps.photoStrip?.(stop.key, { max: 5 });
        const head = pinMark ? [time, pinMark] : [time];
        if (photos) {
            const body = document.createElement('div');
            body.className = 'flex-grow-1 min-w-0';
            body.append(text, photos);
            item.append(...head, badge, icon, body);
        } else {
            item.append(...head, badge, icon, text);
        }
        // Les quatre actions vivent dans un conteneur superposé au bout de la
        // ligne (`.parcours-stop-actions`, positionné en absolu par le CSS) :
        // elles n'encombrent plus le flux — le texte prend toute la largeur
        // au repos — et n'apparaissent qu'au survol, au focus clavier dans la
        // ligne, à son survol sur la carte et pendant son ajustement.
        const actions = document.createElement('div');
        actions.className = 'parcours-stop-actions';
        if (deps.playFromStop) {
            const play = button('btn btn-sm btn-ghost-secondary parcours-stop-play', 'ti-player-play',
                t('Lire depuis ici'));
            play.addEventListener('click', () => deps.playFromStop(stop));
            actions.append(play);
        }

        const position = movable.indexOf(stop);
        if (position >= 0) {
            const up = button('btn btn-sm btn-ghost-secondary parcours-stop-up', 'ti-arrow-up', t('Monter'));
            up.disabled = position === 0;
            up.addEventListener('click', () => deps.moveStop(day, stop.key, -1));
            const down = button('btn btn-sm btn-ghost-secondary parcours-stop-down', 'ti-arrow-down', t('Descendre'));
            down.disabled = position === movable.length - 1;
            down.addEventListener('click', () => deps.moveStop(day, stop.key, 1));
            actions.append(up, down);
            // Poignée de glisser-déposer (Pointer Events, cf. bindDrag) :
            // décorative — le clavier réordonne par les flèches et la liste
            // déroulante « Journée » du panneau d'ajustement.
            const grip = document.createElement('span');
            grip.className = 'parcours-stop-grip';
            grip.setAttribute('aria-hidden', 'true');
            grip.title = t('Glisser pour réordonner');
            const gripIcon = document.createElement('i');
            gripIcon.className = 'ti ti-grip-vertical';
            grip.append(gripIcon);
            actions.append(grip);
        }
        if (actions.children.length > 0) item.append(actions);
        return editKey === stop.key ? [item, renderEditPanel(stop, day)] : [item];
    }

    // Ajustements par clé, recalculés quand la liste change (la fusion locale
    // la remplace à chaque geste) : une ligne de trajet en lit plusieurs.
    let overridesMemo = { list: null, map: new Map() };
    function overridesMap() {
        const list = s().inputs?.overrides || null;
        if (overridesMemo.list !== list) {
            overridesMemo = { list, map: new Map((list || []).map((o) => [o.key, o])) };
        }
        return overridesMemo.map;
    }

    // Longueur des chemins de trace, par identité du chemin.
    const pathKmMemo = new WeakMap();

    // Ligne de trajet entre deux étapes consécutives : pictogramme et mode
    // effectif (le même que la tête de lecture), distance et durée de
    // l'horaire. Un clic ouvre le choix du mode, attaché à CE segment
    // (`leg:<départ>><arrivée>`, parcours_reconstruct.mjs) — y compris au
    // départ d'une base.
    function renderLegRow(day, from, to) {
        const pairKey = `${from.key}>${to.key}`;
        const leg = day.legs.find((l) => l.from === from.key && l.to === to.key) || null;
        const forced = forcedLegMode(overridesMap(), from.key, to.key);
        const groundKm = groundDistanceKm([from.lon, from.lat], [to.lon, to.lat]);
        // Trajet sur une trace GPS : chemin connu sans itinéraire calculé.
        const path = leg?.routed ? null : (deps.legPathOf?.(pairKey) || null);
        let km = leg?.km ?? groundKm;
        if (path) {
            if (!pathKmMemo.has(path)) pathKmMemo.set(path, pathLengthKm(path));
            km = pathKmMemo.get(path);
        }
        const scheduled = (to.arrivalMin ?? NaN) - ((from.arrivalMin ?? NaN) + (from.visitMin ?? 0));
        const minutes = Number.isFinite(scheduled) && scheduled > 0 ? scheduled : (leg?.minutes ?? NaN);
        // Mode doux du parcours (à pied, ou à vélo) : celui des trajets courts.
        const softMode = s().ordered?.softMode || 'walk';
        const travel = { mode: path ? 'track' : (leg?.mode || softMode), km, forced };
        const mode = travelModeOf(travel, minutes, softMode);
        // Ce que l'app choisirait sans mode imposé : selon la vitesse sur une
        // trace, selon la distance à vol d'oiseau sinon (comme le routage).
        const auto = path ? travelModeOf({ ...travel, forced: null }, minutes, softMode)
            : legModeFor(groundKm, null, { ...RECONSTRUCT_DEFAULTS, softMode });
        const open = editLegKey === pairKey;

        const item = document.createElement('li');
        item.className = 'parcours-leg';
        if (open) item.classList.add('is-open');
        item.dataset.legKey = pairKey;
        item.dataset.fromKey = from.key;
        item.dataset.toKey = to.key;
        item.dataset.mode = mode;
        if (forced) item.dataset.forced = forced;

        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'btn btn-link btn-sm p-0 parcours-leg-toggle';
        toggle.setAttribute('aria-expanded', String(open));
        toggle.title = t('Choisir comment est fait ce trajet');
        const icon = document.createElement('i');
        icon.className = `ti ${LEG_ICONS[mode] || 'ti-walk'}`;
        icon.setAttribute('aria-hidden', 'true');
        // Trait aux couleurs des modes : le pictogramme en prend la couleur.
        const style = deps.stopStyle();
        if (style.trail_color_by === 'mode') icon.style.color = trailColorFor(style, 0, mode);
        const parts = [legModeLabel(mode), formatKm(km)];
        if (Number.isFinite(minutes)) parts.push(legDurationText(minutes));
        if (path) parts.push(t('trace GPS'));
        const text = document.createElement('span');
        text.className = 'parcours-leg-text';
        text.textContent = parts.join(' · ');
        toggle.append(icon, text);
        if (forced) {
            const lock = document.createElement('i');
            lock.className = 'ti ti-lock parcours-leg-forced';
            lock.setAttribute('aria-hidden', 'true');
            const hidden = document.createElement('span');
            hidden.className = 'visually-hidden';
            hidden.textContent = t('mode imposé');
            toggle.append(lock, hidden);
        }
        toggle.addEventListener('click', () => {
            editLegKey = open ? null : pairKey;
            render();
        });
        item.append(toggle);

        if (open) {
            const group = document.createElement('div');
            group.className = 'btn-group btn-group-sm flex-wrap parcours-leg-modes';
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', t('Mode du trajet'));
            for (const choice of LEG_CHOICES) {
                const active = (forced || '') === choice;
                const option = document.createElement('button');
                option.type = 'button';
                option.className = `btn ${active ? 'btn-primary' : 'btn-outline-secondary'} parcours-leg-mode`;
                option.dataset.mode = choice || 'auto';
                option.setAttribute('aria-pressed', String(active));
                option.textContent = choice
                    ? legModeLabel(choice)
                    : t('Automatique (${mode})', { mode: legModeLabel(auto) });
                option.addEventListener('click', () => {
                    editLegKey = null;
                    saveLegMode(from, to, choice || null, forced);
                });
                group.append(option);
            }
            item.append(group);
        }
        return item;
    }

    // Mode imposé d'un trajet (null : automatique). Un ancien ajustement posé
    // sur l'étape de départ (avant le 2026-12-02) est converti en ajustement
    // du segment dans le même envoi.
    function saveLegMode(from, to, mode, current) {
        const legacy = overridesMap().get(from.key)?.legMode;
        if (mode === current && !legacy) {
            render();
            return;
        }
        const patches = [{ key: legOverrideKey(from.key, to.key), legMode: mode }];
        if (legacy) patches.push({ key: from.key, legMode: null });
        deps.saveOverrides(patches);
    }

    function renderExcludedRow(stop) {
        const item = document.createElement('li');
        item.className = 'parcours-stop is-excluded d-flex align-items-center gap-2 py-1';
        item.dataset.stopKey = stop.key;
        if (stop.placeId != null) item.dataset.placeId = stop.placeId;
        const label = document.createElement('div');
        label.className = 'flex-grow-1 min-w-0 text-muted';
        const name = document.createElement('div');
        name.className = 'text-truncate text-decoration-line-through';
        name.textContent = stopLabel(stop);
        const detail = document.createElement('div');
        detail.className = 'small';
        detail.textContent = t('exclue du parcours');
        label.append(name, detail);
        const restore = button('btn btn-sm btn-outline-secondary parcours-stop-restore', 'ti-arrow-back-up',
            t('Réintégrer'), { text: t('Réintégrer') });
        restore.addEventListener('click', () => deps.saveOverrides([{ key: stop.key, excluded: false }]));
        item.append(label, restore);
        return [item];
    }

    // Panneau d'ajustement d'une étape : heure épinglée, journée, exclusion ;
    // pour un lieu ou une base, son heure et sa suppression.
    function renderEditPanel(stop, day) {
        const { ordered } = s();
        const panel = document.createElement('li');
        panel.className = 'parcours-stop-edit card card-body py-2 px-3 mb-2';
        panel.dataset.editKey = stop.key;
        // Le halo suit le focus ou la souris jusque dans le panneau.
        panel.addEventListener('mouseenter', () => deps.setHoveredStop(stop));
        panel.addEventListener('mouseleave', () => deps.setHoveredStop(null));
        panel.addEventListener('focusin', () => deps.setHoveredStop(stop));
        panel.addEventListener('focusout', (event) => {
            if (!panel.contains(event.relatedTarget)) deps.setHoveredStop(null);
        });
        const place = deps.placeOf(stop);

        if (!isDerivedStop(stop)) {
            const row = document.createElement('div');
            row.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const label = document.createElement('label');
            label.className = 'small';
            label.textContent = t('Heure');
            const input = document.createElement('input');
            input.type = 'time';
            input.className = 'form-control form-control-sm w-auto parcours-edit-time';
            const pinned = deps.pinnedTimeOf(stop);
            input.value = pinned || minutesToTime(stop.arrivalMin);
            label.htmlFor = input.id = `parcoursEditTime-${stop.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            const pin = button('btn btn-sm btn-outline-primary parcours-edit-pin', 'ti-pin', t('Épingler cette heure'),
                { text: t('Épingler') });
            pin.addEventListener('click', () => deps.pinStopTime(stop, input.value));
            row.append(label, input, pin);
            if (pinned) {
                const unpin = button('btn btn-sm btn-link parcours-edit-unpin', 'ti-x', t('Retirer l’heure épinglée'),
                    { text: t('Retirer') });
                unpin.addEventListener('click', () => deps.pinStopTime(stop, null));
                row.append(unpin);
            }
            // Heure estimée (« ≈ ») : la provenance, retirée du détail des
            // lignes, s'explique ici — là où l'utilisateur peut l'épingler.
            if (stop.confidence !== CONFIDENCE_ANCHORED) {
                const reason = reasonLabel(stop.reason);
                if (reason) {
                    const hint = document.createElement('span');
                    hint.className = 'small text-muted parcours-edit-reason';
                    hint.textContent = reason;
                    row.append(hint);
                }
            }
            panel.append(row);

            // Durée de visite : vide = durée estimée du type de l'étape ; les
            // heures des étapes suivantes suivent la durée imposée.
            const visitRow = document.createElement('div');
            visitRow.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const visitLabel = document.createElement('label');
            visitLabel.className = 'small';
            visitLabel.textContent = t('Durée de visite');
            const visitInput = document.createElement('input');
            visitInput.type = 'number';
            visitInput.min = '0';
            visitInput.max = '720';
            visitInput.step = '5';
            visitInput.placeholder = t('${n} min', { n: visitMinutes(stop) });
            visitInput.className = 'form-control form-control-sm parcours-edit-visit';
            visitInput.style.width = '5.5rem';
            const visitOverride = deps.overrideOf(stop.key)?.visitMin;
            visitInput.value = Number.isFinite(visitOverride) ? visitOverride : '';
            visitLabel.htmlFor = visitInput.id = `parcoursEditVisit-${stop.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            const visitHint = document.createElement('span');
            visitHint.className = 'small text-muted';
            visitHint.textContent = t('min');
            visitInput.addEventListener('change', () => {
                const value = visitInput.value === '' ? null : Math.max(0, Math.min(720, Math.round(Number(visitInput.value) || 0)));
                // La suppression de l'input pendant le re-rendu relance change
                // sur blur : ignorer la valeur déjà appliquée.
                if (value === (deps.overrideOf(stop.key)?.visitMin ?? null)) return;
                deps.saveOverrides([{ key: stop.key, visitMin: value }]);
            });
            visitRow.append(visitLabel, visitInput, visitHint);
            panel.append(visitRow);
        }

        if (isCountedStop(stop) && ordered.days.length > 1) {
            const row = document.createElement('div');
            row.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const label = document.createElement('label');
            label.className = 'small';
            label.textContent = t('Journée');
            const select = document.createElement('select');
            select.className = 'form-select form-select-sm w-auto parcours-edit-day';
            label.htmlFor = select.id = `parcoursEditDay-${stop.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            for (const option of ordered.days) {
                const opt = document.createElement('option');
                opt.value = option.date;
                opt.textContent = formatDay(option.date, { weekday: 'short', day: 'numeric', month: 'short' });
                opt.selected = option.date === day.date;
                select.append(opt);
            }
            select.addEventListener('change', () => {
                // Géocache ajoutée à la main : la journée est celle de son
                // lieu (son rang dans l'ancienne journée tombe).
                if (place) {
                    deps.updatePlace(place.id, { date: select.value });
                    if (deps.overrideOf(stop.key)?.rank != null) deps.saveOverrides([{ key: stop.key, rank: null }]);
                    return;
                }
                // Retour à la journée d'origine : l'ajustement disparaît.
                const original = stop.movedFrom || day.date;
                deps.saveOverrides([{ key: stop.key, day: select.value === original ? null : select.value, rank: null }]);
            });
            row.append(label, select);
            panel.append(row);
        }

        if (place) {
            // Nom : enregistré à l'Entrée, à la sortie du champ ou au bouton.
            const nameRow = document.createElement('div');
            nameRow.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const nameLabel = document.createElement('label');
            nameLabel.className = 'small';
            nameLabel.textContent = t('Nom');
            const nameInput = document.createElement('input');
            nameInput.type = 'text';
            nameInput.maxLength = 80;
            nameInput.className = 'form-control form-control-sm w-auto parcours-edit-place-name';
            nameInput.value = place.name || '';
            nameLabel.htmlFor = nameInput.id = `parcoursEditPlaceName-${place.id}`;
            let applied = place.name || '';
            const saveName = () => {
                const name = nameInput.value.trim();
                // La suppression de l'input pendant le re-rendu relance
                // change sur blur : ignorer la valeur déjà appliquée.
                if (name === applied) return;
                applied = name;
                deps.updatePlace(place.id, { name });
            };
            nameInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') saveName(); });
            nameInput.addEventListener('change', saveName);
            const rename = button('btn btn-sm btn-outline-primary parcours-edit-place-rename', 'ti-check',
                t('Renommer'), { text: t('Renommer') });
            rename.addEventListener('click', saveName);
            nameRow.append(nameLabel, nameInput, rename);
            panel.append(nameRow);
            if (place.kind === KIND_CACHE) panel.append(renderManualCacheFields(place));
        }
        if (place && place.kind !== KIND_CACHE) {
            // Type et journée : un lieu est rattaché à une journée, une base peut
            // valoir pour toutes.
            const metaRow = document.createElement('div');
            metaRow.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
            const kindLabel = document.createElement('label');
            kindLabel.className = 'small';
            kindLabel.textContent = t('Type');
            const kindSelect = document.createElement('select');
            kindSelect.className = 'form-select form-select-sm w-auto parcours-edit-place-kind';
            kindLabel.htmlFor = kindSelect.id = `parcoursEditPlaceKind-${place.id}`;
            for (const [value, text] of [[KIND_PLACE, t('Lieu')], [KIND_BASE, t('Base')]]) {
                const opt = document.createElement('option');
                opt.value = value;
                opt.textContent = text;
                kindSelect.append(opt);
            }
            kindSelect.value = place.kind;
            kindSelect.addEventListener('change', () => {
                const patch = { kind: kindSelect.value };
                // Une base de toutes les journées n'a pas de date : un lieu en
                // exige une — celle du jour où elle s'affichait.
                if (patch.kind === KIND_PLACE && !place.date) patch.date = day.date;
                deps.updatePlace(place.id, patch);
            });
            const dayLabel = document.createElement('label');
            dayLabel.className = 'small';
            dayLabel.textContent = t('Journée');
            const daySelect = document.createElement('select');
            daySelect.className = 'form-select form-select-sm w-auto parcours-edit-place-day';
            dayLabel.htmlFor = daySelect.id = `parcoursEditPlaceDay-${place.id}`;
            const all = document.createElement('option');
            all.value = '';
            all.textContent = t('Toutes les journées');
            all.disabled = place.kind !== KIND_BASE;
            all.hidden = place.kind !== KIND_BASE;
            daySelect.append(all);
            for (const option of ordered.days) {
                const opt = document.createElement('option');
                opt.value = option.date;
                opt.textContent = formatDay(option.date, { weekday: 'short', day: 'numeric', month: 'short' });
                daySelect.append(opt);
            }
            daySelect.value = place.date || '';
            daySelect.addEventListener('change', () => deps.updatePlace(place.id, { date: daySelect.value || null }));
            metaRow.append(kindLabel, kindSelect, dayLabel, daySelect);
            // Rôle d'une base : départ et retour, ou une seule extrémité — partir
            // d'un hôtel, dormir ailleurs.
            if (place.kind === KIND_BASE) {
                const roleLabel = document.createElement('label');
                roleLabel.className = 'small';
                roleLabel.textContent = t('Rôle');
                const roleSelect = document.createElement('select');
                roleSelect.className = 'form-select form-select-sm w-auto parcours-edit-place-role';
                roleLabel.htmlFor = roleSelect.id = `parcoursEditPlaceRole-${place.id}`;
                for (const [value, text] of [['both', t('Départ et retour')],
                        ['start', t('Départ seulement')], ['end', t('Arrivée seulement')]]) {
                    const opt = document.createElement('option');
                    opt.value = value;
                    opt.textContent = text;
                    roleSelect.append(opt);
                }
                roleSelect.value = ['start', 'end'].includes(place.role) ? place.role : 'both';
                roleSelect.addEventListener('change', () => deps.updatePlace(place.id, { role: roleSelect.value }));
                metaRow.append(roleLabel, roleSelect);
            }
            // Catégorie d'affichage : icône dans la liste et sur la carte ; le
            // comportement reste celui du type.
            const catLabel = document.createElement('label');
            catLabel.className = 'small';
            catLabel.textContent = t('Catégorie');
            const catSelect = document.createElement('select');
            catSelect.className = 'form-select form-select-sm w-auto parcours-edit-place-category';
            catLabel.htmlFor = catSelect.id = `parcoursEditPlaceCategory-${place.id}`;
            for (const value of deps.placeCategories) {
                const opt = document.createElement('option');
                opt.value = value;
                opt.textContent = categoryOptionLabel(value);
                catSelect.append(opt);
            }
            catSelect.value = deps.placeCategories.includes(place.category) ? place.category : 'other';
            catSelect.addEventListener('change', () => deps.updatePlace(place.id, { category: catSelect.value }));
            metaRow.append(catLabel, catSelect);
            panel.append(metaRow);
            // Icône libre pour la catégorie « custom ».
            if (place.category === 'custom') {
                const picker = document.createElement('div');
                picker.className = 'parcours-icon-picker mb-2';
                const selected = /^ti-[a-z0-9-]+$/.test(place.icon || '') ? place.icon : deps.customIcons[0];
                deps.buildIconPicker(picker, selected, (cls) => deps.updatePlace(place.id, { icon: cls }));
                panel.append(picker);
            }
        }

        const actions = document.createElement('div');
        actions.className = 'd-flex gap-2 flex-wrap';
        const locate = button('btn btn-sm btn-outline-secondary parcours-edit-locate', 'ti-focus-2',
            t('Voir sur la carte'), { text: t('Voir sur la carte') });
        locate.addEventListener('click', () => {
            const map = deps.getMap();
            if (!map) return;
            map.getView().animate({
                center: ol.proj.fromLonLat([stop.lon, stop.lat]),
                zoom: Math.max(map.getView().getZoom() || 0, 15),
                duration: 300,
            });
        });
        actions.append(locate);
        if (place) {
            const move = button('btn btn-sm btn-outline-secondary parcours-edit-place-move', 'ti-map-pin',
                t('Déplacer sur la carte'), { text: t('Déplacer sur la carte') });
            move.addEventListener('click', () => deps.startPlaceMove(place));
            actions.append(move);
        }
        if (isCountedStop(stop) && !place) {
            const exclude = button('btn btn-sm btn-outline-danger parcours-edit-exclude', 'ti-eye-off',
                t('Exclure du parcours'), { text: t('Exclure du parcours') });
            exclude.addEventListener('click', () => deps.excludeStop(stop));
            actions.append(exclude);
        } else if (place) {
            const label = place.kind === KIND_BASE ? t('Supprimer la base')
                : place.kind === KIND_CACHE ? t('Supprimer la géocache') : t('Supprimer le lieu');
            const remove = button('btn btn-sm btn-outline-danger parcours-edit-delete-place', 'ti-trash',
                label, { text: label });
            remove.addEventListener('click', () => {
                editKey = null;
                deps.deletePlace(place.id);
            });
            actions.append(remove);
        }
        panel.append(actions);
        return panel;
    }

    // Géocache ajoutée à la main : code GC et type de cache, enregistrés au
    // changement. Un code refusé par le serveur est signalé par un toast et
    // le panneau se redessine avec la valeur gardée.
    function renderManualCacheFields(place) {
        const row = document.createElement('div');
        row.className = 'd-flex align-items-center gap-2 flex-wrap mb-2';
        const codeLabel = document.createElement('label');
        codeLabel.className = 'small';
        codeLabel.textContent = t('Code GC');
        const codeInput = document.createElement('input');
        codeInput.type = 'text';
        codeInput.maxLength = 10;
        codeInput.spellcheck = false;
        codeInput.className = 'form-control form-control-sm text-uppercase parcours-edit-cache-code';
        codeInput.style.width = '7.5rem';
        codeInput.placeholder = 'GC…';
        codeInput.value = place.code || '';
        codeLabel.htmlFor = codeInput.id = `parcoursEditCacheCode-${place.id}`;
        let applied = place.code || '';
        const saveCode = () => {
            const code = codeInput.value.trim().toUpperCase();
            if (code === applied) return;
            applied = code;
            deps.updatePlace(place.id, { code: code || null });
        };
        codeInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') saveCode(); });
        codeInput.addEventListener('change', saveCode);
        const typeLabel = document.createElement('label');
        typeLabel.className = 'small';
        typeLabel.textContent = t('Type de cache');
        const typeSelect = document.createElement('select');
        typeSelect.className = 'form-select form-select-sm w-auto parcours-edit-cache-type';
        typeLabel.htmlFor = typeSelect.id = `parcoursEditCacheType-${place.id}`;
        const types = [...MANUAL_CACHE_TYPES];
        if (place.cacheType && !types.includes(place.cacheType)) types.push(place.cacheType);
        for (const type of types) {
            const opt = document.createElement('option');
            opt.value = type;
            opt.textContent = type;
            typeSelect.append(opt);
        }
        typeSelect.value = place.cacheType || types[0];
        typeSelect.addEventListener('change', () => deps.updatePlace(place.id, { cacheType: typeSelect.value }));
        row.append(codeLabel, codeInput, typeLabel, typeSelect);
        return row;
    }

    // Panneau d'ajustement d'une étape ouvert dans la liste (onglet Données).
    function openDetails(key) {
        editKey = key;
        expandDayOf(key);
        render();
        deps.showDataTab();
        el('parcoursStops')?.querySelector(`[data-edit-key="${CSS.escape(key)}"]`)
            ?.scrollIntoView({ block: 'nearest' });
    }

    // Étape en cours de lecture (null : lecture finie) : sa ligne est marquée
    // et amenée en vue — sans reconstruire la liste, appelé à chaque
    // changement d'étape. Une journée repliée reste repliée (ligne masquée,
    // rien à faire défiler).
    function markPlaying(key) {
        if (key === playingKey) return;
        playingKey = key;
        const box = el('parcoursStops');
        if (!box) return;
        for (const row of box.querySelectorAll('.parcours-stop.is-playing')) row.classList.remove('is-playing');
        if (key === null) return;
        const row = box.querySelector(`.parcours-stop[data-stop-key="${CSS.escape(key)}"]`);
        if (!row) return;
        row.classList.add('is-playing');
        row.scrollIntoView({ block: 'nearest' });
    }

    // Parcours changé ou fermé : rien de la liste précédente ne se reporte.
    function reset() {
        editKey = null;
        editLegKey = null;
        playingKey = null;
        collapsedDays.clear();
        cancelDrag();
        filterText = '';
        const input = el('parcoursStopsSearch');
        if (input) input.value = '';
    }

    // « Tout plier / Tout déplier » : bascule puis reconstruction de la liste.
    function toggleCollapseAll() {
        const days = s().ordered?.days || [];
        const allCollapsed = days.length > 0 && days.every((d) => collapsedDays.has(d.date));
        collapsedDays = allCollapsed ? new Set() : new Set(days.map((d) => d.date));
        render();
    }

    return {
        render,
        openDetails,
        reset,
        toggleCollapseAll,
        markPlaying,
        playingKey: () => playingKey,
        setEditKey: (key) => { editKey = key; },
        getEditKey: () => editKey,
        parkingsByDate: dayParkings,
    };
}
