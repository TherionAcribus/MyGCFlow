// Panneau d'association d'étapes à un parking (lot « boucles parking ») :
// la boucle explicite { keys, back, mode } est écrite SUR le lieu parking
// — ni rangs ni modes de trajets ne sont posés ailleurs, la reconstruction
// (parcours_reconstruct.mjs) ordonne le bloc, ferme la boucle après la
// dernière cache et mode les trajets intérieurs.
//
// Choix du parking : indiqué dans les fiches des caches (waypoints,
// suggestParkingsForStops), déjà posé à la journée (réutilisation), ou
// nouveau (nom et coordonnées saisis). Les propositions à moins de 60 m
// d'un parking posé ne sont pas offertes — le parking est dans « existants »
// (même règle que les propositions de la liste, lot 1).
//
// Les écritures passent par les wrappers createPlace/updatePlace injectés
// (parcours_data.js) : historique d'annulation et verrous respectés de fait.

import { t } from './notifications.js';
import { getBsModal } from './ui_bootstrap.js';
import { parseLatLon } from './coords_parse.mjs';
import { isCountedStop, KIND_PLACE, PARKING_CATEGORY } from './parcours_reconstruct.mjs';
import { suggestParkingsForStops } from './parcours_parkings.mjs';

const el = (id) => document.getElementById(id);

// deps : { getState, createPlace, updatePlace, adjustmentsLocked }
// getState() → { ordered, inputs }
export function createLoopPanel(deps) {
    // Ouverture en cours : clés des étapes (ordre du parcours), journée,
    // propositions et parkings posés calculés à l'ouverture.
    let current = null;

    const modal = () => getBsModal(el('parcoursLoopModal'));

    function isParkingPlace(place) {
        return place?.kind === KIND_PLACE && place?.category === PARKING_CATEGORY;
    }

    // Radios du choix de parking, reconstruites à chaque ouverture :
    // « suggest:<i> » (proposition des fiches), « place:<id> » (parking posé
    // à la journée), « new » (nouveau parking saisi à la main).
    function renderChoices({ suggestions, existing, selected }) {
        const box = el('parcoursLoopChoices');
        if (!box) return;
        const nodes = [];
        const group = (label) => {
            const head = document.createElement('div');
            head.className = 'form-label small mb-1 mt-2';
            head.textContent = label;
            nodes.push(head);
        };
        const radio = (value, label, hint = '') => {
            const wrap = document.createElement('label');
            wrap.className = 'form-check d-flex align-items-baseline gap-1';
            const input = document.createElement('input');
            input.type = 'radio';
            input.name = 'parcoursLoopChoice';
            input.value = value;
            input.className = 'form-check-input parcours-loop-choice';
            input.checked = value === selected;
            input.addEventListener('change', syncNewFields);
            const text = document.createElement('span');
            text.className = 'form-check-label';
            text.textContent = label;
            wrap.append(input, text);
            if (hint) {
                const badge = document.createElement('span');
                badge.className = 'badge bg-green-lt ms-1';
                badge.textContent = hint;
                text.append(document.createTextNode(' '), badge);
            }
            nodes.push(wrap);
        };
        if (suggestions.length) {
            group(t('Parkings indiqués dans les fiches'));
            suggestions.forEach((s, i) => {
                const hint = s.codes.length > 1 ? t('indiqué par ${n} caches', { n: s.codes.length }) : '';
                radio(`suggest:${i}`, s.name || t('Parking'), hint);
            });
        }
        if (existing.length) {
            group(t('Parkings déjà posés'));
            for (const place of existing) radio(`place:${place.id}`, place.name || t('Parking'));
        }
        radio('new', t('Nouveau parking'));
        box.replaceChildren(...nodes);
    }

    function choice() {
        return document.querySelector('input[name="parcoursLoopChoice"]:checked')?.value || null;
    }

    // Les champs du nouveau parking ne servent que pour ce choix.
    function syncNewFields() {
        const fields = el('parcoursLoopNewFields');
        if (fields) fields.hidden = choice() !== 'new';
    }

    // entries : [{ stop, day }] — étapes comptées d'une même journée (les
    // points d'entrée grisent les autres cas). En édition — une partie des
    // étapes appartient déjà à la boucle d'un parking posé — le panneau est
    // pré-rempli de ce parking et « Retirer l'association » est offert.
    function open(entries) {
        const { ordered, inputs } = deps.getState() || {};
        if (!ordered || !inputs) return;
        const counted = (Array.isArray(entries) ? entries : []).filter(({ stop }) => isCountedStop(stop));
        if (!counted.length) return;
        const day = counted[0].day;
        if (!counted.every((entry) => entry.day.date === day.date)) return;
        const keySet = new Set(counted.map(({ stop }) => stop.key));
        // Clés dans leur ordre actuel du parcours, pas celui de la sélection.
        const keys = day.stops.filter((stop) => keySet.has(stop.key)).map((stop) => stop.key);
        const places = Array.isArray(inputs.places) ? inputs.places : [];
        const date = day.date;
        const existing = places.filter((place) => isParkingPlace(place) && place.date === date);
        // Boucle déjà posée sur une partie des étapes : édition.
        const editPlace = existing.find((place) =>
            Array.isArray(place.loop?.keys) && place.loop.keys.some((key) => keySet.has(key))) || null;
        const codes = counted.map(({ stop }) => stop.code).filter(Boolean);
        const dayPlaces = places.filter((place) => place.date == null || place.date === date);
        const first = day.stops.find((stop) => keySet.has(stop.key));
        const suggestions = suggestParkingsForStops(codes, inputs.parkings, dayPlaces,
            { near: first ? [first.lon, first.lat] : null });
        current = { keys, date, suggestions, existing, editPlace };

        const title = el('parcoursLoopTitleText');
        if (title) {
            title.textContent = keys.length === 1
                ? t('Parking pour 1 cache')
                : t('Parking pour ${n} caches', { n: keys.length });
        }
        const selected = editPlace ? `place:${editPlace.id}`
            : suggestions.length ? 'suggest:0' : 'new';
        renderChoices({ suggestions, existing, selected });
        syncNewFields();
        // Mode des trajets intérieurs : celui de la boucle en édition, sinon
        // le mode doux du parcours.
        const soft = editPlace?.loop?.mode || ordered.softMode || inputs.parcours?.soft_mode || 'walk';
        const modeInput = el(soft === 'bike' ? 'parcoursLoopModeBike' : 'parcoursLoopModeWalk');
        if (modeInput) modeInput.checked = true;
        const back = el('parcoursLoopBack');
        if (back) back.checked = editPlace?.loop?.back !== false;
        const saveLabel = el('btnParcoursLoopSaveLabel');
        if (saveLabel) saveLabel.textContent = editPlace ? t('Mettre à jour') : t('Créer la boucle');
        const remove = el('btnParcoursLoopRemove');
        if (remove) remove.hidden = !editPlace;
        const nameInput = el('parcoursLoopName');
        if (nameInput) nameInput.value = '';
        const coordsInput = el('parcoursLoopCoords');
        if (coordsInput) {
            coordsInput.value = '';
            coordsInput.classList.remove('is-invalid');
        }
        modal()?.show();
    }

    function loopPayload() {
        return {
            keys: current.keys,
            back: el('parcoursLoopBack')?.checked !== false,
            mode: el('parcoursLoopModeBike')?.checked ? 'bike' : 'walk',
        };
    }

    async function save() {
        if (!current || deps.adjustmentsLocked()) return;
        const value = choice();
        if (!value) return;
        const loop = loopPayload();
        const { date, suggestions, existing } = current;
        let ok = false;
        if (value === 'new') {
            const coordsInput = el('parcoursLoopCoords');
            const coords = parseLatLon(coordsInput?.value || '');
            if (!coords) {
                coordsInput?.classList.add('is-invalid');
                coordsInput?.focus();
                return;
            }
            coordsInput.classList.remove('is-invalid');
            const name = (el('parcoursLoopName')?.value || '').trim() || t('Parking');
            ok = await deps.createPlace({
                kind: KIND_PLACE, category: PARKING_CATEGORY, name: name.slice(0, 80),
                lat: coords.lat, lon: coords.lon, date, time: null, loop,
            });
        } else if (value.startsWith('suggest:')) {
            const suggestion = suggestions[Number(value.slice('suggest:'.length))];
            if (!suggestion) return;
            ok = await deps.createPlace({
                kind: KIND_PLACE, category: PARKING_CATEGORY, name: (suggestion.name || t('Parking')).slice(0, 80),
                lat: suggestion.lat, lon: suggestion.lon, date, time: null, loop,
            });
        } else if (value.startsWith('place:')) {
            const place = existing.find((p) => `place:${p.id}` === value);
            if (!place) return;
            ok = await deps.updatePlace(place.id, { loop });
        }
        // En édition, choisir un AUTRE parking déplace l'association : la
        // boucle est retirée du parking d'origine, sinon les clés resteraient
        // réclamées par deux boucles (la première dans l'ordre l'emporterait
        // à la reconstruction). Retrait après succès de la création.
        if (ok && current.editPlace && value !== `place:${current.editPlace.id}`) {
            await deps.updatePlace(current.editPlace.id, { loop: null });
        }
        if (ok) modal()?.hide();
    }

    async function removeAssociation() {
        if (!current?.editPlace || deps.adjustmentsLocked()) return;
        const ok = await deps.updatePlace(current.editPlace.id, { loop: null });
        if (ok) modal()?.hide();
    }

    let bound = false;
    function bind() {
        if (bound) return;
        bound = true;
        el('btnParcoursLoopSave')?.addEventListener('click', save);
        el('btnParcoursLoopRemove')?.addEventListener('click', removeAssociation);
    }
    bind();

    return { open };
}
