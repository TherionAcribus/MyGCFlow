// Pose d'un lieu, d'une base ou d'une géocache oubliée du parcours ouvert :
// « Ajouter un lieu » arme un clic sur la carte (curseur `parcours-picking`,
// Échap annule), le formulaire recueille nom/journée/heure/type/rôle/
// catégorie — et l'icône libre de la catégorie « custom » — puis crée le
// lieu. Le point provisoire dessiné par le plan entre le clic et la
// validation lit `draft()`. Déplacer un lieu posé (`startMove`) reprend la
// même mécanique.
//
// Géocache ajoutée à la main (type « cache ») : code GC, type de cache. Le
// formulaire peut s'ouvrir sans position (« Ajouter une géocache » de la
// liste) : coordonnées saisies, pointées sur la carte (`startPicking` garde
// le formulaire ouvert), ou reprises de la base locale par le code GC
// (`lookupCache`).
//
// L'état du parcours (journées, verrou de lecture) et les écritures de lieux
// sont injectés — pas d'import de parcours_data.js.
import { t } from './notifications.js';
import { formatDay } from './parcours_labels.mjs';
import { KIND_BASE, KIND_CACHE, KIND_PLACE, RECONSTRUCT_DEFAULTS } from './parcours_reconstruct.mjs';
import { formatLatLon, parseLatLon } from './coords_parse.mjs';

const el = (id) => document.getElementById(id);
const KINDS = [KIND_PLACE, KIND_BASE, KIND_CACHE];
// Types proposés pour une géocache ajoutée à la main : ceux dont la
// reconstruction connaît la durée de visite (une Lab a sa propre source).
export const MANUAL_CACHE_TYPES = Object.freeze(Object.keys(RECONSTRUCT_DEFAULTS.visitMin)
    .filter((type) => type !== 'Lab Cache'));
const GC_CODE_RE = /^GC[0-9A-Z]{1,8}$/;

// deps : { getState, adjustmentsLocked, createPlace, updatePlace, button,
//          renderLayer, getMap, customIcons, lookupCache?, stopsWithCode?,
//          parkingsForDay? }
// getState() → { ordered }
// lookupCache(code) → Promise<{ known, name, type, lat, lon, foundOn }>
// stopsWithCode(code) → étapes du parcours portant ce code (doublon signalé)
export function createPlaceForm(deps) {
    const s = () => deps.getState() || {};

    let picking = false;          // en attente d'un clic sur la carte (lieu)
    let pickListener = null;
    let placeDraft = null;        // { lon, lat } du lieu en cours de saisie
    let placeIconDraft = null;    // icône choisie pour la catégorie « custom »
    let placeMoveId = null;       // lieu déplacé par un clic (startMove)
    let clickMutedUntil = 0;      // clic de pose/déplacement : ne pas l'ouvrir en étape
    let lookupSeq = 0;            // recherche de code GC en vol (la dernière gagne)
    let lookedUp = '';            // dernier code recherché

    // Formulaire ouvert : le clic pose (ou repose) le point provisoire sans
    // rouvrir le formulaire — « Pointer sur la carte ». Fermé : il l'ouvre.
    function startPicking() {
        if (!s().ordered || deps.adjustmentsLocked()) return;
        const map = deps.getMap();
        if (!map) return;
        cancel();
        picking = true;
        map.getTargetElement()?.classList.add('parcours-picking');
        const hint = el('parcoursPlaceHint');
        if (hint) hint.hidden = false;
        const formOpen = isFormOpen();
        pickListener = map.once('singleclick', (event) => {
            pickListener = null;
            clickMutedUntil = performance.now() + 400;
            stopPicking();
            const at = lonLatOf(event);
            if (!at) return;
            const [lon, lat] = at;
            if (formOpen && isFormOpen()) {
                setDraft({ lon, lat });
                deps.renderLayer();
            } else {
                openForm({ lon, lat });
            }
        });
    }

    // Position du clic : `lonLatAt` (vue 3D : la carte MapLibre, relief
    // compris) prime sur la coordonnée OpenLayers, fausse en 3D — sa vue y
    // est masquée et ne suit pas la caméra. null : clic hors du sol (ciel).
    function lonLatOf(event) {
        if (deps.lonLatAt) return deps.lonLatAt(event.pixel);
        return ol.proj.toLonLat(event.coordinate);
    }

    function isFormOpen() {
        const form = el('parcoursPlaceForm');
        return !!form && !form.hidden;
    }

    function stopPicking() {
        picking = false;
        deps.getMap()?.getTargetElement()?.classList.remove('parcours-picking');
        const hint = el('parcoursPlaceHint');
        if (hint) hint.hidden = true;
    }

    function cancel() {
        placeMoveId = null;
        if (pickListener) {
            ol.Observable.unByKey(pickListener);
            pickListener = null;
        }
        stopPicking();
    }

    // Déplacer un lieu ou une base posée : même mécanique que la pose d'un
    // lieu — un clic sur la carte envoie les nouvelles coordonnées.
    function startMove(place) {
        if (!s().ordered || deps.adjustmentsLocked()) return;
        const map = deps.getMap();
        if (!map) return;
        cancel();
        picking = true;
        placeMoveId = place.id;
        map.getTargetElement()?.classList.add('parcours-picking');
        const hint = el('parcoursPlaceHint');
        if (hint) hint.hidden = false;
        pickListener = map.once('singleclick', (event) => {
            pickListener = null;
            clickMutedUntil = performance.now() + 400;
            stopPicking();
            const id = placeMoveId;
            placeMoveId = null;
            const at = lonLatOf(event);
            if (!at) return;
            const [lon, lat] = at;
            deps.updatePlace(id, { lat, lon });
        });
    }

    // `at` : { lon, lat } du clic, ou null (géocache ajoutée depuis la liste :
    // position à saisir, pointer ou reprendre de la base locale). `category`
    // présélectionne la catégorie (« parking » au geste dédié).
    function openForm(at, { kind = KIND_PLACE, category = null } = {}) {
        const form = el('parcoursPlaceForm');
        if (!form) return;
        placeDraft = at && Number.isFinite(at.lon) && Number.isFinite(at.lat) ? { lon: at.lon, lat: at.lat } : null;
        const days = el('parcoursPlaceDay');
        if (days) {
            days.replaceChildren();
            const all = document.createElement('option');
            all.value = '';
            all.textContent = t('Toutes les journées');
            all.dataset.baseOnly = '1';
            days.append(all);
            for (const day of s().ordered?.days || []) {
                const opt = document.createElement('option');
                opt.value = day.date;
                opt.textContent = formatDay(day.date, { weekday: 'short', day: 'numeric', month: 'short' });
                days.append(opt);
            }
            // Proposition : la première journée qui a des étapes.
            const first = (s().ordered?.days || []).find((day) => day.stops.length > 0);
            days.value = first?.date || '';
        }
        showDraftCoords();
        el('parcoursPlaceName').value = '';
        el('parcoursPlaceTime').value = '';
        el('parcoursPlaceKind').value = KINDS.includes(kind) ? kind : KIND_PLACE;
        el('parcoursPlaceCode').value = '';
        fillCacheTypes(MANUAL_CACHE_TYPES[0]);
        lookedUp = '';
        lookupSeq++;
        setLookup('');
        el('parcoursPlaceRole').value = 'both';
        el('parcoursPlaceCategory').value = category || 'other';
        placeIconDraft = deps.customIcons[0];
        buildIconPicker(el('parcoursPlaceIcons'), placeIconDraft, (cls) => {
            placeIconDraft = cls;
            markIconPicker(el('parcoursPlaceIcons'), cls);
            deps.renderLayer();
        });
        syncForm();
        renderParkingSuggestions();
        form.hidden = false;
        // Géocache : le code d'abord (il peut tout remplir) ; sans position,
        // les coordonnées sinon.
        el(kind === KIND_CACHE ? 'parcoursPlaceCode' : 'parcoursPlaceName')?.focus();
    }

    function showDraftCoords() {
        const coords = el('parcoursPlaceCoords');
        if (!coords) return;
        coords.value = placeDraft ? formatLatLon(placeDraft) : '';
        coords.classList.remove('is-invalid');
    }

    function setDraft({ lon, lat }) {
        placeDraft = { lon, lat };
        showDraftCoords();
    }

    // Coordonnées saisies : le point provisoire suit (et la carte s'y
    // centre s'il sort de la vue) ; illisibles, le champ est marqué.
    function applyTypedCoords() {
        const coords = el('parcoursPlaceCoords');
        if (!coords) return;
        if (!coords.value.trim()) {
            placeDraft = null;
            coords.classList.remove('is-invalid');
            deps.renderLayer();
            return;
        }
        const parsed = parseLatLon(coords.value);
        if (!parsed) {
            coords.classList.add('is-invalid');
            return;
        }
        setDraft(parsed);
        deps.renderLayer();
        revealDraft();
    }

    function revealDraft() {
        const map = deps.getMap();
        if (!map || !placeDraft) return;
        const view = map.getView();
        const point = ol.proj.fromLonLat([placeDraft.lon, placeDraft.lat]);
        const extent = view.calculateExtent(map.getSize());
        if (!ol.extent.containsCoordinate(extent, point)) view.animate({ center: point, duration: 300 });
    }

    // Types de cache du formulaire ; un type venu de la base locale hors de
    // la liste (Project APE…) y est ajouté pour rester choisi.
    function fillCacheTypes(selected) {
        const select = el('parcoursPlaceCacheType');
        if (!select) return;
        const types = [...MANUAL_CACHE_TYPES];
        if (selected && !types.includes(selected)) types.push(selected);
        select.replaceChildren(...types.map((type) => {
            const opt = document.createElement('option');
            opt.value = type;
            opt.textContent = type;
            return opt;
        }));
        select.value = selected || types[0];
    }

    function setLookup(text, { warn = false } = {}) {
        const box = el('parcoursPlaceLookup');
        const row = el('parcoursPlaceLookupRow');
        if (box) {
            box.textContent = text;
            box.classList.toggle('text-warning', warn);
            box.classList.toggle('text-muted', !warn);
        }
        if (row) row.hidden = !text || el('parcoursPlaceKind')?.value !== KIND_CACHE;
    }

    // Code GC saisi : ce que la base locale en sait (My Finds, fiches lues
    // par le favori) remplit les champs encore vides — jamais un champ déjà
    // rempli à la main. Une cache déjà dans le parcours est signalée.
    async function lookupCode() {
        const input = el('parcoursPlaceCode');
        if (!input) return;
        const code = input.value.trim().toUpperCase();
        input.value = code;
        if (code === lookedUp) return;
        lookedUp = code;
        const seq = ++lookupSeq;
        input.classList.remove('is-invalid');
        if (!code) {
            setLookup('');
            return;
        }
        if (!GC_CODE_RE.test(code)) {
            input.classList.add('is-invalid');
            setLookup(t('Code GC invalide (GC suivi de lettres et de chiffres)'), { warn: true });
            return;
        }
        const notes = [];
        const already = deps.stopsWithCode?.(code) || [];
        if (already.length) notes.push(t('Déjà dans le parcours : vérifiez avant d’ajouter un doublon.'));
        let cache = null;
        if (deps.lookupCache) {
            try {
                cache = await deps.lookupCache(code);
            } catch {
                cache = null;
            }
        }
        if (seq !== lookupSeq) return;
        if (cache?.known) {
            const name = el('parcoursPlaceName');
            if (name && !name.value.trim() && cache.name) name.value = cache.name.slice(0, 80);
            if (cache.type) fillCacheTypes(cache.type);
            if (!placeDraft && Number.isFinite(cache.lat) && Number.isFinite(cache.lon)) {
                setDraft({ lon: cache.lon, lat: cache.lat });
                deps.renderLayer();
                revealDraft();
            }
            notes.unshift(cache.foundOn
                ? t('Connue de vos données (trouvée le ${day}) : champs remplis.',
                    { day: formatDay(cache.foundOn, { day: 'numeric', month: 'short', year: 'numeric' }) })
                : t('Connue de vos données : champs remplis.'));
        } else if (cache) {
            notes.unshift(t('Inconnue de vos données : complétez le nom, le type et la position.'));
        }
        setLookup(notes.join(' '), { warn: already.length > 0 });
    }

    // Grille d'icônes Tabler de la catégorie « custom » : boutons `aria-pressed`,
    // `onPick(cls)` au choix.
    function buildIconPicker(container, selected, onPick) {
        if (!container) return;
        container.replaceChildren();
        for (const cls of deps.customIcons) {
            const btn = deps.button('parcours-icon-choice', cls, t('Icône ${icon}', { icon: cls.slice(3) }));
            btn.classList.toggle('is-selected', cls === selected);
            btn.setAttribute('aria-pressed', String(cls === selected));
            btn.addEventListener('click', () => onPick(cls));
            container.append(btn);
        }
    }

    function markIconPicker(container, selected) {
        for (const btn of container?.querySelectorAll('.parcours-icon-choice') || []) {
            const on = !!btn.querySelector('i')?.classList.contains(selected);
            btn.classList.toggle('is-selected', on);
            btn.setAttribute('aria-pressed', String(on));
        }
    }

    // Parkings cités par les fiches de la journée choisie : une puce chacun,
    // qui remplit nom et position du lieu en cours de saisie.
    function renderParkingSuggestions() {
        const row = el('parcoursPlaceParkingRow');
        const box = el('parcoursPlaceParkings');
        if (!row || !box) return;
        box.replaceChildren();
        const cache = el('parcoursPlaceKind')?.value === KIND_CACHE;
        const parking = el('parcoursPlaceCategory')?.value === 'parking';
        const date = el('parcoursPlaceDay')?.value || '';
        const suggestions = !cache && parking && date ? (deps.parkingsForDay?.(date) || []) : [];
        row.hidden = suggestions.length === 0;
        for (const suggestion of suggestions) {
            const name = suggestion.name || t('Parking');
            const chip = deps.button('btn btn-sm btn-outline-secondary parcours-place-parking', 'ti-parking', name, { text: name });
            chip.addEventListener('click', () => {
                const input = el('parcoursPlaceName');
                if (input) input.value = name.slice(0, 80);
                setDraft({ lon: suggestion.lon, lat: suggestion.lat });
                deps.renderLayer();
                revealDraft();
            });
            box.append(chip);
        }
    }

    // Une base peut valoir pour toutes les journées et n'a pas d'heure ; un lieu
    // a toujours sa journée.
    function syncForm() {
        const kind = el('parcoursPlaceKind')?.value;
        const base = kind === KIND_BASE;
        const cache = kind === KIND_CACHE;
        const days = el('parcoursPlaceDay');
        const all = days?.querySelector('option[data-base-only]');
        if (all) {
            all.hidden = !base;
            all.disabled = !base;
            if (!base && days.value === '') days.value = days.options[1]?.value || '';
        }
        const timeRow = el('parcoursPlaceTimeRow');
        if (timeRow) timeRow.hidden = base;
        const roleRow = el('parcoursPlaceRoleRow');
        if (roleRow) roleRow.hidden = !base;
        // Géocache : code et type au lieu de la catégorie (son repère est
        // celui d'une trouvaille).
        for (const id of ['parcoursPlaceCodeRow', 'parcoursPlaceCacheTypeRow']) {
            const row = el(id);
            if (row) row.hidden = !cache;
        }
        const lookupRow = el('parcoursPlaceLookupRow');
        if (lookupRow) lookupRow.hidden = !cache || !el('parcoursPlaceLookup')?.textContent;
        const categoryRow = el('parcoursPlaceCategoryRow');
        if (categoryRow) categoryRow.hidden = cache;
        const iconRow = el('parcoursPlaceIconRow');
        if (iconRow) iconRow.hidden = cache || el('parcoursPlaceCategory')?.value !== 'custom';
        const name = el('parcoursPlaceName');
        if (name) name.placeholder = (cache ? name.dataset.placeholderCache : name.dataset.placeholderPlace) || '';
        renderParkingSuggestions();
        // Le point provisoire prend la forme du type et de la catégorie choisis.
        deps.renderLayer();
    }

    function closeForm() {
        placeDraft = null;
        lookupSeq++;
        // Une pointe en attente pour ce formulaire n'a plus d'objet.
        if (picking && !placeMoveId) cancel();
        const form = el('parcoursPlaceForm');
        if (form) form.hidden = true;
        const parkingRow = el('parcoursPlaceParkingRow');
        if (parkingRow) parkingRow.hidden = true;
        el('parcoursPlaceParkings')?.replaceChildren();
        deps.renderLayer();
    }

    // Entrées du menu « Ajouter », champs du formulaire et Échap.
    function bind() {
        el('btnParcoursAddPlace')?.addEventListener('click', () => {
            if (picking) cancel();
            else startPicking();
        });
        // Géocache oubliée : formulaire tout de suite, position à venir.
        el('btnParcoursAddCache')?.addEventListener('click', () => {
            if (!s().ordered || deps.adjustmentsLocked()) return;
            cancel();
            openForm(null, { kind: KIND_CACHE });
            el('parcoursPlaceForm')?.scrollIntoView({ block: 'nearest' });
        });
        // Parking : même formulaire, catégorie déjà choisie — les parkings
        // cités par les fiches y sont proposés, sans armer le clic carte.
        el('btnParcoursAddParking')?.addEventListener('click', () => {
            if (!s().ordered || deps.adjustmentsLocked()) return;
            cancel();
            openForm(null, { kind: KIND_PLACE, category: 'parking' });
            el('parcoursPlaceForm')?.scrollIntoView({ block: 'nearest' });
        });
        el('btnParcoursPlacePick')?.addEventListener('click', () => {
            if (picking) cancel();
            else startPicking();
        });
        el('parcoursPlaceCoords')?.addEventListener('change', applyTypedCoords);
        el('parcoursPlaceCoords')?.addEventListener('keydown', (event) => {
            // Entrée dans le champ : appliquer sans soumettre le formulaire.
            if (event.key !== 'Enter') return;
            event.preventDefault();
            applyTypedCoords();
        });
        el('parcoursPlaceCode')?.addEventListener('change', lookupCode);
        el('parcoursPlaceCode')?.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            lookupCode();
        });
        el('parcoursPlaceKind')?.addEventListener('change', syncForm);
        el('parcoursPlaceCategory')?.addEventListener('change', syncForm);
        el('parcoursPlaceDay')?.addEventListener('change', renderParkingSuggestions);
        el('btnParcoursPlaceCancel')?.addEventListener('click', closeForm);
        el('parcoursPlaceForm')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            // Coordonnées tapées puis validées d'un clic : pas encore lues.
            const coords = el('parcoursPlaceCoords');
            if (coords && coords.value.trim() && !coords.classList.contains('is-invalid')) {
                const typed = parseLatLon(coords.value);
                if (typed && (!placeDraft || formatLatLon(typed) !== formatLatLon(placeDraft))) setDraft(typed);
            }
            if (!placeDraft) {
                coords?.classList.add('is-invalid');
                coords?.focus();
                return;
            }
            const kind = el('parcoursPlaceKind').value;
            const cache = kind === KIND_CACHE;
            const category = cache ? 'other' : el('parcoursPlaceCategory').value;
            const code = el('parcoursPlaceCode').value.trim().toUpperCase();
            const ok = await deps.createPlace({
                kind,
                name: el('parcoursPlaceName').value,
                lat: placeDraft.lat,
                lon: placeDraft.lon,
                date: el('parcoursPlaceDay').value || null,
                time: kind !== KIND_BASE ? (el('parcoursPlaceTime').value || null) : null,
                role: kind === KIND_BASE ? (el('parcoursPlaceRole').value || 'both') : 'both',
                category,
                icon: category === 'custom' ? placeIconDraft : null,
                ...(cache ? { code: code || null, cacheType: el('parcoursPlaceCacheType').value || null } : {}),
            });
            if (ok) closeForm();
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && picking) cancel();
        });
    }

    return {
        bind,
        startPicking,
        startMove,
        openForm,
        closeForm,
        buildIconPicker,
        cancel,
        // Pose annulée et formulaire fermé (parcours quitté).
        dismiss: () => { cancel(); closeForm(); },
        setDraft,
        isPicking: () => picking,
        draft: () => placeDraft,
        draftIcon: () => placeIconDraft,
        isClickMuted: () => performance.now() < clickMutedUntil,
    };
}
