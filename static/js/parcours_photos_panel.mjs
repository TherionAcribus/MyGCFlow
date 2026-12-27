// Panneau « Photos » du parcours ouvert (lots 4, 8, 9 et 10) : grille des
// vignettes, lieux proposés, détail (rattachement à une étape, légende,
// masquage, cadrage), réglages d'affichage et envoi. La préhension et le
// dessin en lecture restent dans parcours_data.js.
//
// L'état du parcours ouvert arrive par `getState()` ; les opérations qui
// touchent le parcours entier (création de lieu, aperçu de lecture, envois
// mutualisés, rechargement, verrou des ajustements) sont injectées — pas
// d'import de parcours_data.js.
import { showConfirmation, showToast, t } from './notifications.js';
import { CONFIG } from './init.js';
import {
    calibrationOffset,
    formatDay,
    formatKm,
    formatOffset,
    gcCacheLink,
    matchLabel,
    stopLabel,
    stopTime,
} from './parcours_labels.mjs';
import {
    KIND_PLACE,
    isDerivedStop,
    minutesToTime,
} from './parcours_reconstruct.mjs';
import {
    MATCH_GPS,
    MATCH_LOG,
    MATCH_MANUAL,
    MATCH_TIME,
    MATCH_TRACK,
    PHOTO_FILTERS,
    PHOTO_FILTER_ALL,
    PHOTO_MATCH_RADIUS_M,
    PHOTO_TIME_WINDOW_MIN,
    UNLINKED_DAY_OUTSIDE,
    UNLINKED_FAR,
    UNLINKED_LOG_ABSENT,
    UNLINKED_OTHER_DAY,
    UNLINKED_TIME_GAP,
    cameraKey,
    cameraOffsets,
    explainUnlinked,
    hasPosition,
    suggestCameraOffsets,
    pairCandidates,
    pairOffset,
    photoClock,
    photoGridGroups,
    photoInFilter,
    photoTimeTrusted,
    suggestPhotoPlaces,
    withTrackPositions,
} from './parcours_photos.mjs';
import {
    PHOTO_DISPLAY_PRESETS,
    PHOTO_LAYOUT_NONE,
    PHOTO_ZOOM_RANGE,
    isFullFrame,
    normalizePhotoDisplay,
    photoCrop,
    photoCropRect,
    photoDisplayPreset,
    photoScreenTime,
    photoSlots,
} from './parcours_photo_layout.mjs';
import { formatDurationHuman } from './video_timing.mjs';

const el = (id) => document.getElementById(id);

// Pictogramme de la source du rattachement, en bas à gauche de la vignette
// (le libellé complet reste dans la bulle `title`).
const MATCH_ICONS = Object.freeze({
    [MATCH_MANUAL]: 'ti-hand-click',
    [MATCH_GPS]: 'ti-map-pin',
    [MATCH_TRACK]: 'ti-route',
    [MATCH_TIME]: 'ti-clock',
    [MATCH_LOG]: 'ti-message-circle',
});

// « 420 m » (à 10 m près), « 1,2 km » au-delà.
function formatMeters(m) {
    return m < 1000 ? t('${m} m', { m: Math.round(m / 10) * 10 }) : formatKm(m / 1000);
}

// Étape telle que la liste la nomme : « 3. Le vieux pont ».
function stopRef(stop) {
    return `${Number.isFinite(stop?.index) ? `${stop.index}. ` : ''}${stopLabel(stop)}`;
}

// Explication d'une photo rattachée à rien (explainUnlinked) : `near` =
// étape proposée, `clock` = heure corrigée de la photo, `inPlaces` = elle
// figure dans les lieux proposés, plus bas dans l'onglet.
function unlinkedText(why, near, clock, inPlaces) {
    const day = (iso) => formatDay(iso, { weekday: 'long', day: 'numeric', month: 'long' });
    const s = why.suggestion;
    switch (why.reason) {
        case UNLINKED_LOG_ABSENT:
            return t('Photo du log de ${code}, une cache qui n’est pas une étape du parcours (exclue ou sans position).',
                { code: why.code || '?' });
        case UNLINKED_OTHER_DAY:
            return near ? t('Prise à ${distance} de ${stop}, mais datée du ${day} alors que cette étape est le ${stopDay} : l’horloge de l’appareil est peut-être décalée.', {
                distance: formatMeters(s.distanceM), stop: stopRef(near), day: day(why.date), stopDay: day(s.date),
            }) : '';
        case UNLINKED_FAR: {
            if (!near) return '';
            const text = t('À ${distance} de l’étape la plus proche (${stop}) : au-delà de ${radius}, elle n’est rattachée à aucune étape.', {
                distance: formatMeters(s.distanceM), stop: stopRef(near), radius: formatMeters(PHOTO_MATCH_RADIUS_M),
            });
            if (!inPlaces) return text;
            const place = t('Vous pouvez aussi faire de cet endroit un lieu du parcours (« Photos hors des étapes », plus bas).');
            return `${text} ${place}`;
        }
        case UNLINKED_DAY_OUTSIDE:
            return t('Datée du ${day}, un jour sans étape dans le parcours : si l’horloge de l’appareil est décalée, recalez-la ; sinon, choisissez l’étape à la main.',
                { day: day(why.date) });
        case UNLINKED_TIME_GAP:
            return near ? t('Prise à ${time}, sans position : aucune étape visitée à moins de ${window} min de cette heure. La plus proche : ${stop} (${stopTime}).', {
                time: minutesToTime(clock?.minutes), window: PHOTO_TIME_WINDOW_MIN, stop: stopRef(near), stopTime: stopTime(near),
            }) : '';
        default:
            return t('Ni heure ni position dans la photo : choisissez son étape à la main.');
    }
}

const PHOTO_DISPLAY_FIELDS = Object.freeze({
    layout: 'parcoursPhotoLayout',
    side: 'parcoursPhotoSide',
    anchor: 'parcoursPhotoAnchor',
    strip_edge: 'parcoursPhotoStripEdge',
    frame: 'parcoursPhotoFrame',
    effect: 'parcoursPhotoEffect',
    overflow: 'parcoursPhotoOverflow',
    pin_shape: 'parcoursPhotoPinShape',
});
const PHOTO_DISPLAY_FLAGS = Object.freeze({
    leader: 'parcoursPhotoLeader',
    strip_reset: 'parcoursPhotoStripReset',
    strip_all: 'parcoursPhotoStripAll',
    stack: 'parcoursPhotoStack',
    pin: 'parcoursPhotoPin',
    tilt: 'parcoursPhotoTilt',
    ken_burns: 'parcoursPhotoKenBurns',
    en_route: 'parcoursPhotoEnRoute',
    pano_pan: 'parcoursPhotoPanoPan',
    day_recap: 'parcoursPhotoDayRecap',
    pin_group: 'parcoursPhotoPinGroup',
    flash: 'parcoursPhotoFlash',
});

// deps : { getState, uploads, button, fetchJson, reloadAdjustments,
//          receiveAdjustments, adjustmentsLocked, stopByKey, createPlace,
//          previewPhoto, evictPhotoImages, getMap, getPhotoDisplay,
//          setPhotoDisplay, savePhotoDisplay, resetPhotoDisplay,
//          makePhotoDisplayDefault, photoDisplayScope, previewState,
//          shownPhotoId, reopenPausedAt, msPerQuantum, clockRunning,
//          deferTimeline, applyTimeline, setPhotoFocus, pickStop,
//          cancelStopPick }
// getState() → { inputs, ordered, photoMatches, photoPositions, timeline,
//                selectedId }
export function createPhotosPanel(deps) {
    const s = () => deps.getState() || {};
    let photoDetailId = null;    // photo dont le panneau est ouvert
    let photosDirty = false;     // panneau à refaire à l'ouverture de l'onglet Photos
    // Grille : filtre, et sélection de plusieurs photos (Ctrl / Maj + clic)
    // pour les rattacher, masquer ou supprimer d'un coup. `gridOrder` : ids
    // dans l'ordre affiché (plage d'un Maj + clic).
    let photoFilter = PHOTO_FILTER_ALL;
    const selectedIds = new Set();
    let selectAnchor = null;
    let gridOrder = [];
    // Photos des lieux proposés (renderPhotoPlaces, avant le détail) : le
    // détail d'une photo trop loin des étapes y renvoie.
    let placePhotoIds = new Set();
    // Recalages proposés (suggestCameraOffsets) : Map clé d'appareil →
    // proposition, recalculée seulement quand parcours, photos, rattachements
    // ou recalages changent ; propositions écartées (« clé|décalage ») pour
    // la session — une autre valeur proposée plus tard se montre à nouveau.
    // « Sur la carte » : photos dont l'étape se choisit d'un clic sur le plan
    // (parcours_plan.mjs › pickStop), null hors de ce mode.
    let pickTarget = null;       // { ids }
    let offsetSuggestions = new Map();
    let offsetSuggestionsFor = null;
    const dismissedOffsets = new Set();
    // Recalage par une paire : photo dont le sélecteur de référence est
    // ouvert, et référence choisie (ids).
    let pairFor = null;
    let pairRef = null;
    // Cadrage montré mais pas encore enregistré (`values` : aspect, focusX,
    // focusY, zoom). Les flèches du clavier déplacent ce brouillon, qui
    // part en une requête quand la frappe s'arrête (un appui maintenu en
    // envoyait des dizaines). Les envois se suivent : une réponse ancienne
    // n'écrase jamais une valeur plus récente.
    const CROP_SAVE_DELAY_MS = 400;
    let cropDraft = null;        // { pid, id, values }
    let cropSent = null;         // dernier brouillon parti
    let cropTimer = 0;
    let cropQueue = Promise.resolve();

    function photoUrl(photo, thumb = false) {
        // `?v=` : empreinte du fichier — un id réattribué après une
        // suppression ne ressort pas l'ancienne image du cache (immutable).
        const version = photo.file ? `?v=${encodeURIComponent(photo.file)}` : '';
        return `${CONFIG.BASE_URL}/api/parcours/${s().selectedId}/photos/${photo.id}/${thumb ? 'thumb' : 'file'}${version}`;
    }

    function photoById(id) {
        return (s().inputs?.photos || []).find((photo) => photo.id === id) || null;
    }

    // Nom d'appareil affiché : le numéro de série du boîtier s'il est connu.
    function cameraName(photo) {
        return photo.camera && photo.cameraSerial
            ? t('${camera} (n° ${serial})', { camera: photo.camera, serial: photo.cameraSerial })
            : photo.camera || '';
    }

    // Nom d'appareil d'une ligne de recalage : « Appareil inconnu » sans
    // marque ni modèle dans l'EXIF.
    function deviceName(photo) {
        return cameraName(photo) || t('Appareil inconnu');
    }

    async function upload(files) {
        if (!s().selectedId || deps.adjustmentsLocked() || files.length === 0) return;
        await deps.uploads.run('photo', files);
    }

    async function linkPhoto(id, stopKey) {
        if (!s().selectedId || deps.adjustmentsLocked()) return;
        const pid = s().selectedId;
        try {
            await deps.fetchJson(`/api/parcours/${pid}/photos/${id}`, {
                method: 'PATCH', body: JSON.stringify({ stopKey }),
            });
            await deps.reloadAdjustments(pid);
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    // Réglages d'affichage d'une photo (lot 8). Masquer ou montrer change le
    // temps d'écran : reconstruction complète, refusée pendant une lecture.
    // Légende et cadrage ne touchent que le dessin : la photo est remplacée
    // en mémoire, le détail et la carte redessinés — pas la grille, qu'ils
    // ne changent pas. → true si enregistré.
    async function patchPhoto(id, patch, pid = s().selectedId) {
        if (!pid) return false;
        // Favorite : priorité au-delà du plafond, donc chronologie refaite.
        const rebuilds = 'hidden' in patch || 'favorite' in patch;
        if (rebuilds && deps.adjustmentsLocked()) {
            renderPhotoDetail();
            return false;
        }
        try {
            const { photo } = await deps.fetchJson(`/api/parcours/${pid}/photos/${id}`, {
                method: 'PATCH', body: JSON.stringify(patch),
            });
            const { inputs: fresh } = s();
            if (!fresh || !photo || pid !== s().selectedId) return false;
            const photos = (fresh.photos || []).map((p) => (p.id === photo.id ? photo : p));
            if (rebuilds) {
                deps.receiveAdjustments({ photos }, pid);
            } else {
                fresh.photos = photos;
                renderPhotoDetail();
                deps.getMap()?.render();
            }
            return true;
        } catch (error) {
            showToast(error.message, 'error');
            renderPhotoDetail();
            return false;
        }
    }

    // Brouillon de la photo `id` du parcours ouvert, ou null.
    function draftOf(id) {
        return cropDraft?.pid === s().selectedId && cropDraft.id === id ? cropDraft : null;
    }

    // Cadrage affiché : celui enregistré, le brouillon en attente par-dessus,
    // puis `extra` (geste en cours, pas encore confié au brouillon).
    function cropOf(photo, extra = null) {
        return { ...photoCrop(photo), ...(draftOf(photo.id)?.values || {}), ...(extra || {}) };
    }

    // Confie un changement de cadrage au brouillon, enregistré après `delay`
    // sans autre changement (0 : tout de suite, pour un geste terminé). Le
    // brouillon d'une autre photo part d'abord.
    function saveCrop(id, values, delay = 0) {
        const pid = s().selectedId;
        if (!pid) return;
        const same = draftOf(id);
        if (cropDraft && !same) flushCrop();
        // Toujours un nouvel objet : flushCrop reconnaît ainsi un brouillon
        // modifié pendant son envoi.
        cropDraft = { pid, id, values: { ...(same?.values || {}), ...values } };
        clearTimeout(cropTimer);
        cropTimer = setTimeout(flushCrop, delay);
    }

    function flushCrop() {
        clearTimeout(cropTimer);
        cropTimer = 0;
        const draft = cropDraft;
        if (!draft || draft === cropSent) return cropQueue;
        cropSent = draft;
        cropQueue = cropQueue.then(async () => {
            await patchPhoto(draft.id, draft.values, draft.pid);
            // Pas modifié entre-temps : enregistré (ou refusé) — le détail
            // montre de nouveau la photo telle qu'elle est.
            if (cropDraft === draft) {
                cropDraft = null;
                renderPhotoDetail();
            }
        });
        return cropQueue;
    }

    async function deletePhoto(id) {
        if (!s().selectedId || deps.adjustmentsLocked()) return;
        const pid = s().selectedId;
        try {
            await deps.fetchJson(`/api/parcours/${pid}/photos/${id}`, { method: 'DELETE' });
            deps.evictPhotoImages(id);
            if (photoDetailId === id) photoDetailId = null;
            if (draftOf(id)) {
                clearTimeout(cropTimer);
                cropDraft = null;
            }
            await deps.reloadAdjustments(pid);
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    async function setCameraOffset(camera, offsetMinutes) {
        if (!s().selectedId || deps.adjustmentsLocked()) return;
        const pid = s().selectedId;
        try {
            deps.receiveAdjustments(await deps.fetchJson(`/api/parcours/${pid}/cameras`, {
                method: 'PUT', body: JSON.stringify({ camera, offsetMinutes }),
            }), pid);
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    function render() {
        const { inputs, ordered, photoMatches } = s();
        const card = el('parcoursPhotosCard');
        if (!card) return;
        card.hidden = !inputs;
        const empty = el('parcoursPhotosEmpty');
        if (empty) empty.hidden = !!inputs;
        if (!inputs) return;
        renderPhotoTime();
        // Onglet Photos non affiché : la grille (une vignette par photo,
        // jusqu'à des centaines) n'est pas reconstruite à chaque ajustement
        // fait ailleurs — juste marquée, refaite à l'ouverture de l'onglet.
        const pane = card.closest('.tab-pane');
        if (pane && !pane.classList.contains('active')) {
            photosDirty = true;
            deps.setPhotoFocus?.(null);
            return;
        }
        photosDirty = false;
        const photos = inputs.photos || [];
        const offsets = cameraOffsets(inputs.cameras);
        const summary = el('parcoursPhotoSummary');
        if (summary) {
            const linked = photos.filter((photo) => photoMatches.get(photo.id)?.key).length;
            if (!photos.length) summary.textContent = t('Aucune photo pour ce parcours.');
            else if (photos.length === 1) {
                summary.textContent = linked ? t('1 photo, rattachée à une étape') : t('1 photo, non rattachée');
            } else {
                summary.textContent = linked === 1
                    ? t('${n} photos, 1 rattachée à une étape', { n: photos.length })
                    : t('${n} photos, ${linked} rattachées à une étape', { n: photos.length, linked });
            }
        }

        // Appareils : décalage d'horloge (téléphones géolocalisés : à l'heure ;
        // les autres, heure supposée juste tant qu'ils ne sont pas recalés).
        // Une ligne par clé d'appareil (un boîtier, un modèle sans numéro de
        // série, ou « appareil inconnu » pour des photos datées sans marque ni
        // modèle) ; un modèle recalé garde sa ligne tant qu'un boîtier de ce
        // modèle en hérite, pour pouvoir l'oublier.
        refreshOffsetSuggestions();
        const cameras = el('parcoursCameras');
        if (cameras) {
            const shown = photos.filter((p) => !hasPosition(p) && (p.camera || photoTimeTrusted(p)));
            const keys = new Set(shown.map(cameraKey));
            for (const p of shown) if (offsets.has(p.camera)) keys.add(p.camera);
            const nameOf = new Map();
            for (const p of shown) nameOf.set(cameraKey(p), deviceName(p));
            const modelOf = new Map(shown.map((p) => [cameraKey(p), p.camera]));
            cameras.replaceChildren(...[...keys].sort().map((key) => {
                const name = nameOf.get(key) || key;
                const model = modelOf.get(key) || key;
                const inherited = !offsets.has(key) && model !== key && offsets.has(model);
                const row = document.createElement('div');
                row.className = 'mb-2 parcours-camera';
                row.dataset.camera = key;
                const label = document.createElement('div');
                label.className = 'small mb-1';
                label.textContent = offsets.has(key)
                    ? t('${camera} : horloge recalée (${offset})', { camera: name, offset: formatOffset(offsets.get(key)) })
                    : inherited
                        ? t('${camera} : horloge recalée comme le modèle (${offset})', { camera: name, offset: formatOffset(offsets.get(model)) })
                        : t('${camera} : heure de l’appareil, supposée juste', { camera: name });
                const controls = document.createElement('div');
                controls.className = 'd-flex align-items-center gap-2 flex-wrap';
                const input = document.createElement('input');
                input.type = 'number';
                input.step = '1';
                input.className = 'form-control form-control-sm parcours-camera-offset';
                input.value = String(offsets.get(key) ?? (inherited ? offsets.get(model) : 0));
                input.setAttribute('aria-label', t('Décalage en minutes'));
                const unit = document.createElement('span');
                unit.className = 'small text-muted';
                unit.textContent = t('min');
                const apply = deps.button('btn btn-sm btn-outline-primary parcours-camera-apply', 'ti-clock',
                    t('Recaler l’horloge'), { text: t('Recaler l’horloge') });
                apply.addEventListener('click', () => {
                    const value = Math.round(Number(input.value));
                    if (Number.isFinite(value)) setCameraOffset(key, value);
                });
                controls.append(input, unit, apply);
                if (offsets.has(key)) {
                    const clear = deps.button('btn btn-sm btn-link parcours-camera-clear', 'ti-x', t('Oublier ce recalage'));
                    clear.addEventListener('click', () => setCameraOffset(key, null));
                    controls.append(clear);
                }
                row.append(label, controls);
                const proposal = pendingOffsetSuggestion(key);
                if (proposal) {
                    const current = offsets.get(key) ?? (inherited ? offsets.get(model) : 0);
                    row.append(offsetSuggestionBox(key, proposal, current));
                }
                return row;
            }));
        }

        const restoreFocus = keepDetailFocus();
        renderPhotoGrid(photos, offsets);
        renderPhotoPlaces(ordered);
        renderPhotoDetail();
        restoreFocus();
        renderPhotoDisplay();
    }

    // Recalages proposés : recalculés quand le parcours reconstruit, les
    // photos, leurs rattachements ou les recalages changent (objets
    // remplacés à chaque reconstruction), jamais à chaque rendu.
    function refreshOffsetSuggestions() {
        const { inputs, ordered, photoMatches } = s();
        const key = [ordered, inputs?.photos, photoMatches, inputs?.cameras];
        if (offsetSuggestionsFor && key.every((part, i) => part === offsetSuggestionsFor[i])) return;
        offsetSuggestionsFor = key;
        const list = suggestCameraOffsets(ordered, inputs?.photos || [], photoMatches, cameraOffsets(inputs?.cameras));
        offsetSuggestions = new Map(list.map((item) => [item.camera, item]));
    }

    function pendingOffsetSuggestion(camera) {
        const proposal = offsetSuggestions.get(camera);
        return proposal && !dismissedOffsets.has(`${camera}|${proposal.offsetMinutes}`) ? proposal : null;
    }

    // Encart d'un recalage proposé, sous la ligne de l'appareil : ce que le
    // décalage changerait, l'appliquer d'un clic ou l'écarter.
    function offsetSuggestionBox(camera, proposal, current) {
        const box = document.createElement('div');
        box.className = 'parcours-camera-suggestion';
        box.setAttribute('role', 'status');
        const icon = document.createElement('i');
        icon.className = 'ti ti-bulb';
        icon.setAttribute('aria-hidden', 'true');
        const text = document.createElement('div');
        text.className = 'small';
        const offset = formatOffset(proposal.offsetMinutes);
        const parts = [t('Avec un décalage de ${offset}, ${after} photos sur ${total} se rattacheraient à une étape (${before} aujourd’hui).', {
            offset, after: proposal.after, total: proposal.total, before: proposal.before,
        })];
        if ((proposal.offsetMinutes - current) % 60 === 0) {
            parts.push(t('Un écart d’heures pleines vient souvent de l’heure d’été ou du fuseau d’origine de l’appareil.'));
        }
        text.textContent = parts.join(' ');
        const actions = document.createElement('div');
        actions.className = 'd-flex gap-2 flex-wrap mt-1';
        const apply = deps.button('btn btn-sm btn-primary parcours-camera-suggest-apply', 'ti-clock',
            t('Recaler l’horloge de cet appareil de ${offset}', { offset }), { text: t('Appliquer ${offset}', { offset }) });
        apply.addEventListener('click', () => setCameraOffset(camera, proposal.offsetMinutes));
        const dismiss = deps.button('btn btn-sm btn-link parcours-camera-suggest-dismiss', 'ti-x',
            t('Ne plus proposer ce recalage'), { text: t('Ignorer') });
        dismiss.addEventListener('click', () => {
            dismissedOffsets.add(`${camera}|${proposal.offsetMinutes}`);
            render();
        });
        actions.append(apply, dismiss);
        const body = document.createElement('div');
        body.append(text, actions);
        box.append(icon, body);
        return box;
    }

    // Grille des vignettes, par journée puis par étape (photoGridGroups), avec
    // le filtre courant ; la sélection se réduit aux photos affichées.
    function renderPhotoGrid(photos, offsets) {
        const { photoMatches, ordered } = s();
        const toolbar = el('parcoursPhotoToolbar');
        if (toolbar) toolbar.hidden = photos.length === 0;
        const counts = {
            all: photos.length,
            unlinked: photos.filter((photo) => !photoMatches.get(photo.id)?.key).length,
            favorite: photos.filter((photo) => photo.favorite).length,
            hidden: photos.filter((photo) => photo.hidden).length,
        };
        const labels = {
            all: t('Toutes (${n})', { n: counts.all }),
            unlinked: t('Non rattachées (${n})', { n: counts.unlinked }),
            favorite: t('Favorites (${n})', { n: counts.favorite }),
            hidden: t('Masquées (${n})', { n: counts.hidden }),
        };
        for (const btn of el('parcoursPhotoFilters')?.querySelectorAll('[data-photo-filter]') || []) {
            const active = btn.dataset.photoFilter === photoFilter;
            btn.textContent = labels[btn.dataset.photoFilter];
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-pressed', String(active));
        }

        // Étapes sans photo : sections vides, montrées seulement pendant un
        // glisser (`body.parcours-photo-dragging`) — cibles de dépôt.
        const groups = photoGridGroups(photos, photoMatches, offsets, photoFilter, ordered,
            { emptyStops: photos.length > 0 });
        gridOrder = groups.flatMap((group) => group.ids);
        const shown = new Set(gridOrder);
        for (const id of [...selectedIds]) if (!shown.has(id)) selectedIds.delete(id);

        const grid = el('parcoursPhotos');
        if (grid) {
            // Le détail logé dans l'ancienne grille en sort d'abord (sinon
            // détaché du document avec elle) ; renderPhotoDetail le replace.
            const detail = el('parcoursPhotoDetail');
            if (detail && grid.contains(detail)) homeDetail(detail);
            const blocks = groups.flatMap((group) => [
                dayHeader(group),
                ...group.sections.map((section) => photoSection(section, offsets)),
            ]);
            if (!gridOrder.length && photos.length) {
                const empty = document.createElement('div');
                empty.className = 'small text-muted';
                empty.textContent = t('Aucune photo dans ce filtre.');
                blocks.push(empty);
            }
            grid.replaceChildren(...blocks);
        }
        renderBulk();
    }

    function dayHeader(group) {
        const header = document.createElement('div');
        header.className = 'parcours-photo-day';
        header.dataset.date = group.date || '';
        const empty = group.ids.length === 0;
        header.classList.toggle('is-empty', empty);
        const title = document.createElement('span');
        title.className = 'small fw-medium';
        title.textContent = group.date
            ? formatDay(group.date, { weekday: 'long', day: 'numeric', month: 'long' })
            : t('Sans date');
        const count = document.createElement('span');
        count.className = 'small text-muted';
        count.textContent = group.ids.length === 1 ? t('1 photo') : t('${n} photos', { n: group.ids.length });
        const all = group.ids.every((id) => selectedIds.has(id));
        const select = document.createElement('button');
        select.type = 'button';
        select.className = 'btn btn-sm btn-link p-0 parcours-photo-day-select';
        select.textContent = all ? t('Désélectionner') : t('Tout sélectionner');
        select.setAttribute('aria-label', all
            ? t('Désélectionner les photos de : ${day}', { day: title.textContent })
            : t('Sélectionner les photos de : ${day}', { day: title.textContent }));
        select.addEventListener('click', () => toggleSelection(group.ids, all));
        if (empty) header.append(title);
        else header.append(title, count, select);
        return header;
    }

    // Ajoute des photos à la sélection, ou les en retire (`all` : toutes y
    // sont déjà) ; le détail se referme, comme pour un Ctrl + clic.
    // Choisir l'étape sur la carte pour `ids` : le clic suivant sur une étape
    // du plan les y rattache ; un second appui, Échap ou un clic hors des
    // étapes renonce. Le bouton suit l'état (`aria-pressed`).
    function togglePick(ids) {
        if (pickTarget) {
            deps.cancelStopPick?.();
            return;
        }
        const target = [...ids];
        pickTarget = { ids: target };
        deps.pickStop?.({
            message: target.length === 1
                ? t('Cliquez sur l’étape de cette photo, sur la carte (Échap pour annuler).')
                : t('Cliquez sur l’étape de ces ${n} photos, sur la carte (Échap pour annuler).', { n: target.length }),
            onPick: (stop) => {
                if (target.length === 1) linkPhoto(target[0], stop.key);
                else patchPhotos(target, { stopKey: stop.key });
            },
            onEnd: () => {
                pickTarget = null;
                renderPhotoDetail();
                renderBulk();
            },
        });
        renderPhotoDetail();
        renderBulk();
    }

    function pickButton(ids, className) {
        const picking = !!pickTarget;
        const btn = deps.button(`btn btn-sm ${picking ? 'btn-primary' : 'btn-outline-primary'} ${className}`, 'ti-hand-click',
            picking ? t('Renoncer à choisir l’étape sur la carte') : t('Choisir l’étape en cliquant sur la carte'),
            { text: picking ? t('Cliquez une étape…') : t('Sur la carte') });
        btn.setAttribute('aria-pressed', String(picking));
        btn.addEventListener('click', () => togglePick(ids));
        return btn;
    }

    function cancelPick() {
        if (pickTarget) deps.cancelStopPick?.();
    }

    // --- Ordre des photos d'une étape -----------------------------------------
    //
    // Glisser une vignette (souris, tactile, stylet : événements pointeur —
    // le glisser natif d'une image est coupé) la dépose avant ou après une
    // autre vignette d'une ÉTAPE, ou en fin d'étape sur le reste de sa
    // section : nouvel ordre de l'étape (`PUT …/photos/order`), et, venue
    // d'ailleurs (autre étape, non rattachée), rattachement à la main à cette
    // étape dans la même écriture. Les sections « non rattachées » ne
    // reçoivent rien. Le détail offre aussi « Avant » / « Après ».
    // Pendant le glisser, les étapes sans photo affichée se montrent aussi,
    // en sections vides (photoGridGroups, `emptyStops`) : on peut y déposer
    // une photo comme sur les autres. L'ordre écrit est toujours celui de
    // l'étape ENTIÈRE (stopOrder) — sous un filtre, les photos cachées de
    // l'étape gardent leur rang.
    // Saisie sur une vignette sélectionnée (sélection de plusieurs photos) :
    // toute la sélection part, dans l'ordre de la grille, et se dépose en
    // bloc ; saisie ailleurs, seule cette vignette part.
    let photoDrag = null;        // { id, ids, cells, pointerId, startX, startY, moved, cell, scroller, badge }
    let dropMark = null;         // { section, cell?, after? }
    let muteClick = false;       // le clic qui suit un glisser n'ouvre rien

    async function orderPhotos(stopKey, ids, link = []) {
        const pid = s().selectedId;
        if (!pid || deps.adjustmentsLocked()) {
            render();
            return;
        }
        try {
            const payload = await deps.fetchJson(`/api/parcours/${pid}/photos/order`, {
                method: 'PUT', body: JSON.stringify({ stopKey, ids, link }),
            });
            deps.receiveAdjustments(payload, pid);
        } catch (error) {
            showToast(error.message, 'error');
            render();
        }
    }

    // Ids d'une section d'étape, dans l'ordre affiché.
    function sectionIds(section) {
        return [...section.querySelectorAll('.parcours-photo-thumb')].map((cell) => Number(cell.dataset.photoId));
    }

    // Ordre complet des photos de l'étape `key`, filtre de la grille ignoré.
    function stopOrder(key) {
        const { inputs, photoMatches, ordered } = s();
        const groups = photoGridGroups(inputs?.photos || [], photoMatches, cameraOffsets(inputs?.cameras),
            PHOTO_FILTER_ALL, ordered);
        for (const group of groups) {
            for (const section of group.sections) if (section.key === key) return section.ids;
        }
        return [];
    }

    function stopSection(key) {
        return el('parcoursPhotos')?.querySelector(`.parcours-photo-section[data-stop-key="${CSS.escape(key)}"]`) || null;
    }

    // « Avant » / « Après » du détail : un cran dans l'ordre de son étape.
    function movePhoto(id, step) {
        const key = s().photoMatches?.get(id)?.key;
        const section = key ? stopSection(key) : null;
        if (!section) return;
        const shown = sectionIds(section);
        const at = shown.indexOf(id);
        const to = at + step;
        if (at < 0 || to < 0 || to >= shown.length) return;
        // Échange avec la voisine affichée, dans l'ordre complet de l'étape.
        const ids = stopOrder(key).filter((other) => other !== id);
        const neighbor = ids.indexOf(shown[to]);
        if (neighbor < 0) return;
        ids.splice(step > 0 ? neighbor + 1 : neighbor, 0, id);
        orderPhotos(key, ids);
    }

    function clearDropMark() {
        dropMark?.cell?.classList.remove('is-drop-before', 'is-drop-after');
        dropMark?.section?.classList.remove('is-drop-target');
        dropMark = null;
    }

    // Vignettes estompées et compteur sous le pointeur (plusieurs photos).
    // Les étapes vides qui paraissent (ou disparaissent) décalent la grille :
    // le défilement est compensé pour garder la vignette prise sous le
    // pointeur.
    function dragVisuals(on) {
        if (!photoDrag) return;
        for (const cell of photoDrag.cells) cell.classList.toggle('is-dragging', on);
        const anchor = photoDrag.cell;
        const before = anchor.isConnected ? anchor.getBoundingClientRect().top : null;
        document.body.classList.toggle('parcours-photo-dragging', on);
        if (before !== null && anchor.isConnected) {
            const shift = anchor.getBoundingClientRect().top - before;
            if (shift) {
                if (photoDrag.scroller) photoDrag.scroller.scrollTop += shift;
                else window.scrollBy(0, shift);
            }
        }
        if (on && photoDrag.cells.length > 1 && !photoDrag.badge) {
            const badge = document.createElement('div');
            badge.className = 'parcours-photo-drag-count';
            badge.setAttribute('aria-hidden', 'true');
            badge.textContent = String(photoDrag.cells.length);
            document.body.append(badge);
            photoDrag.badge = badge;
        } else if (!on) {
            photoDrag.badge?.remove();
            photoDrag.badge = null;
        }
    }

    function endPhotoDrag() {
        clearDropMark();
        dragVisuals(false);
        photoDrag = null;
    }

    function onPhotoPointerDown(event) {
        const cell = event.target.closest?.('.parcours-photo-thumb');
        const grid = el('parcoursPhotos');
        if (!cell || event.button !== 0 || !grid?.contains(cell)) return;
        // Ancêtre défilant de la grille, pour l'auto-défilement en bordure.
        let scroller = grid.parentElement;
        while (scroller && !(scroller.scrollHeight > scroller.clientHeight
            && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
        const id = Number(cell.dataset.photoId);
        const cells = selectedIds.has(id) && selectedIds.size > 1
            ? [...grid.querySelectorAll('.parcours-photo-thumb')].filter((other) => selectedIds.has(Number(other.dataset.photoId)))
            : [cell];
        photoDrag = {
            id, ids: cells.map((other) => Number(other.dataset.photoId)), cells,
            pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
            moved: false, cell, scroller, badge: null,
        };
    }

    function onPhotoPointerMove(event) {
        if (!photoDrag || event.pointerId !== photoDrag.pointerId || photoDrag.cancelled) return;
        if (!photoDrag.moved) {
            if (Math.hypot(event.clientX - photoDrag.startX, event.clientY - photoDrag.startY) < 6) return;
            photoDrag.moved = true;
            cancelPick();
            dragVisuals(true);
            try { photoDrag.cell.setPointerCapture(event.pointerId); } catch { /* pointeur déjà relâché */ }
        }
        event.preventDefault();
        if (photoDrag.badge) {
            photoDrag.badge.style.left = `${event.clientX + 14}px`;
            photoDrag.badge.style.top = `${event.clientY + 14}px`;
        }
        clearDropMark();
        const under = document.elementFromPoint(event.clientX, event.clientY);
        const section = under?.closest?.('.parcours-photo-section[data-stop-key]');
        if (section && el('parcoursPhotos')?.contains(section)) {
            const cell = under.closest('.parcours-photo-thumb');
            if (cell && !photoDrag.cells.includes(cell) && section.contains(cell)) {
                const rect = cell.getBoundingClientRect();
                const after = event.clientX > rect.left + rect.width / 2;
                dropMark = { section, cell, after };
                cell.classList.add(after ? 'is-drop-after' : 'is-drop-before');
            } else if (!cell) {
                dropMark = { section };
                section.classList.add('is-drop-target');
            }
        }
        const scroller = photoDrag.scroller;
        if (scroller) {
            const rect = scroller.getBoundingClientRect();
            if (event.clientY < rect.top + 40) scroller.scrollTop -= 12;
            else if (event.clientY > rect.bottom - 40) scroller.scrollTop += 12;
        }
    }

    function onPhotoPointerUp(event) {
        if (!photoDrag || event.pointerId !== photoDrag.pointerId) return;
        const { ids: moving, cells, moved, cancelled } = photoDrag;
        const mark = dropMark;
        clearDropMark();
        if (!moved) {
            endPhotoDrag();
            return;
        }
        // Le clic qui suit le relâcher n'ouvre pas le détail (ni ne le ferme).
        muteClick = true;
        setTimeout(() => { muteClick = false; }, 0);
        const drop = mark && !cancelled ? dropOrder(mark, moving) : null;
        if (drop) {
            // Tout de suite à l'écran — avant que les étapes vides ne se
            // replient (endPhotoDrag), pour que la vignette reste en vue à sa
            // nouvelle place ; l'enregistrement redessine ensuite.
            if (mark.cell) mark.cell[mark.after ? 'after' : 'before'](...cells);
            else mark.section.querySelector('.parcours-photo-grid')?.append(...cells);
            mark.section.classList.remove('is-empty');
            dayHeaderOf(mark.section)?.classList.remove('is-empty');
        }
        endPhotoDrag();
        if (drop) orderPhotos(drop.key, drop.ids, drop.link);
    }

    // Écriture d'un dépôt : ordre complet de l'étape visée (filtre ignoré),
    // photos venues d'ailleurs à y rattacher — null si rien ne change.
    function dropOrder(mark, moving) {
        const key = mark.section.dataset.stopKey;
        const current = stopOrder(key);
        const ids = current.filter((other) => !moving.includes(other));
        let at = ids.length;
        if (mark.cell) {
            const target = ids.indexOf(Number(mark.cell.dataset.photoId));
            if (target >= 0) at = mark.after ? target + 1 : target;
        }
        ids.splice(at, 0, ...moving);
        const link = moving.filter((id) => (s().photoMatches?.get(id)?.key || null) !== key);
        if (!link.length && ids.join() === current.join()) return null;
        return { key, ids, link };
    }

    // En-tête de la journée d'une section (premier en-tête qui la précède).
    function dayHeaderOf(section) {
        let node = section.previousElementSibling;
        while (node && !node.classList.contains('parcours-photo-day')) node = node.previousElementSibling;
        return node;
    }

    function onPhotoPointerCancel(event) {
        if (photoDrag && event.pointerId === photoDrag.pointerId) endPhotoDrag();
    }

    // --- Détail au plus près de sa vignette ------------------------------------
    //
    // Ouvert, le détail s'insère dans la grille juste après la rangée de la
    // vignette cliquée, sur toute la largeur (`is-inline`), une pointe vers
    // elle (`--caret-x`) — plus besoin de descendre sous toute la grille.
    // Fermé, il retourne à sa place d'origine (fin de la carte) : il reste
    // toujours dans le document, ses champs sont trouvés par leur id.
    let detailHome = null;

    function homeDetail(box) {
        detailHome ??= box.parentNode;
        if (box.parentNode !== detailHome) detailHome.append(box);
        box.classList.remove('is-inline');
    }

    function placeDetail() {
        const box = el('parcoursPhotoDetail');
        if (!box) return;
        detailHome ??= box.parentNode;
        const cell = !box.hidden && photoDetailId !== null
            ? el('parcoursPhotos')?.querySelector(`.parcours-photo-thumb[data-photo-id="${photoDetailId}"]`) : null;
        const grid = cell?.parentNode;
        if (!grid) {
            homeDetail(box);
            return;
        }
        // Colonnes réelles de la grille (auto-fill) ; onglet pas encore mis
        // en page : juste après la vignette.
        const cells = [...grid.children].filter((node) => node !== box);
        const cols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter((v) => v.endsWith('px')).length);
        const at = cells.indexOf(cell);
        const rowEnd = cells[Math.min(cells.length - 1, Math.floor(at / cols) * cols + cols - 1)];
        if (box.parentNode !== grid || box.previousElementSibling !== rowEnd) rowEnd.after(box);
        box.classList.add('is-inline');
        const g = grid.getBoundingClientRect();
        const c = cell.getBoundingClientRect();
        if (g.width) box.style.setProperty('--caret-x', `${Math.round(c.left + c.width / 2 - g.left)}px`);
    }

    // Déplacer le détail dans le document lui retire le focus : le champ en
    // cours de saisie (légende, sélecteur…) le retrouve, avec son texte et sa
    // sélection — tant que c'est la même photo.
    function keepDetailFocus() {
        const box = el('parcoursPhotoDetail');
        const active = document.activeElement;
        if (!box || !active || active === document.body || !box.contains(active)) return () => {};
        const id = photoDetailId;
        const caption = active.id === 'parcoursPhotoCaption' ? active.value : null;
        let range = null;
        try {
            if (typeof active.selectionStart === 'number') range = [active.selectionStart, active.selectionEnd];
        } catch { /* champ sans sélection de texte */ }
        return () => {
            if (photoDetailId !== id || box.hidden || !active.isConnected || document.activeElement === active) return;
            if (caption !== null) active.value = caption;
            active.focus({ preventScroll: true });
            if (range) {
                try { active.setSelectionRange(range[0], range[1]); } catch { /* idem */ }
            }
        };
    }

    function toggleSelection(ids, all) {
        cancelPick();
        for (const id of ids) {
            if (all) selectedIds.delete(id);
            else selectedIds.add(id);
        }
        photoDetailId = null;
        render();
    }

    // Section d'une journée : les photos d'une étape (numéro, nom, heure),
    // ou celles rattachées à rien entre deux étapes (`key` null, heures de
    // prise de vue) — puis leurs vignettes.
    function photoSection(section, offsets) {
        const box = document.createElement('div');
        box.className = 'parcours-photo-section';
        const head = document.createElement('div');
        head.className = 'parcours-photo-section-head';
        const stop = section.key ? deps.stopByKey(section.key) : null;
        let name;
        if (section.key) {
            box.dataset.stopKey = section.key;
            name = stop ? stopLabel(stop) : section.key;
            if (Number.isFinite(stop?.index)) {
                const index = document.createElement('span');
                index.className = 'parcours-photo-section-index';
                index.textContent = String(stop.index);
                head.append(index);
            }
            const label = document.createElement('span');
            label.className = 'parcours-photo-section-name';
            label.textContent = name;
            label.title = name;
            head.append(label);
            const gcLink = gcCacheLink(stop, {
                className: 'parcours-photo-section-gc',
                text: '',
                icon: 'ti-external-link',
            });
            if (gcLink) head.append(gcLink);
            const time = stop ? stopTime(stop) : '';
            if (time) {
                const node = document.createElement('span');
                node.className = 'small text-muted';
                node.textContent = time;
                head.append(node);
            }
            if (!section.ids.length) {
                // Étape sans photo : visible pendant un glisser seulement.
                box.classList.add('is-empty');
                const hint = document.createElement('span');
                hint.className = 'small text-muted parcours-photo-section-drop';
                hint.textContent = t('Déposer ici');
                head.append(hint);
                box.append(head, photoGrid([]));
                return box;
            }
        } else {
            box.classList.add('is-loose');
            const icon = document.createElement('i');
            icon.className = 'ti ti-map-pin-off';
            icon.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.className = 'parcours-photo-section-name';
            name = section.ids.length === 1
                ? t('1 photo non rattachée')
                : t('${n} photos non rattachées', { n: section.ids.length });
            label.textContent = name;
            head.append(icon, label);
            // Heures de prise de vue : situent ces photos entre deux étapes.
            const times = section.ids.map((id) => photoClock(photoById(id), offsets)?.minutes)
                .filter(Number.isFinite);
            if (times.length) {
                const from = minutesToTime(Math.min(...times));
                const to = minutesToTime(Math.max(...times));
                const node = document.createElement('span');
                node.className = 'small text-muted';
                node.textContent = from === to ? from : `${from} – ${to}`;
                head.append(node);
            }
        }
        const all = section.ids.every((id) => selectedIds.has(id));
        const select = document.createElement('button');
        select.type = 'button';
        select.className = 'btn btn-sm btn-link p-0 parcours-photo-section-select';
        select.textContent = all ? t('Désélectionner') : t('Sélectionner');
        select.setAttribute('aria-label', all
            ? t('Désélectionner les photos de : ${name}', { name })
            : t('Sélectionner les photos de : ${name}', { name }));
        select.addEventListener('click', () => toggleSelection(section.ids, all));
        head.append(select);
        box.append(head, photoGrid(section.ids));
        return box;
    }

    function photoGrid(ids) {
        const { photoMatches } = s();
        const grid = document.createElement('div');
        grid.className = 'parcours-photo-grid';
        const hiddenNote = t('masquée dans la vidéo');
        const lostNote = t('étape choisie retirée du parcours');
        const selectedNote = t('sélectionnée');
        const favoriteNote = t('favorite');
        grid.append(...ids.map(photoById).filter(Boolean).map((photo) => {
            const match = photoMatches.get(photo.id);
            const selected = selectedIds.has(photo.id);
            const cell = document.createElement('button');
            cell.type = 'button';
            cell.className = 'parcours-photo-thumb';
            cell.classList.toggle('is-linked', !!match?.key);
            cell.classList.toggle('is-active', photoDetailId === photo.id);
            cell.classList.toggle('is-hidden', !!photo.hidden);
            cell.classList.toggle('is-selected', selected);
            cell.classList.toggle('is-favorite', !!photo.favorite);
            cell.dataset.photoId = String(photo.id);
            cell.title = [
                photo.name,
                matchLabel(match, deps.stopByKey(match?.key)),
                match?.lostKey ? lostNote : '',
                photo.favorite ? favoriteNote : '',
                photo.hidden ? hiddenNote : '',
                selected ? selectedNote : '',
            ].filter(Boolean).join(' — ');
            const img = document.createElement('img');
            img.src = photoUrl(photo, true);
            img.alt = photo.name || '';
            img.loading = 'lazy';
            // Glisser natif coupé : la vignette se glisse pour changer
            // d'ordre (onPhotoPointer*), jamais comme un fichier.
            img.draggable = false;
            cell.append(img);
            const sourceIcon = match?.key ? MATCH_ICONS[match.source] : null;
            if (sourceIcon) {
                const badge = document.createElement('i');
                badge.className = `ti ${sourceIcon} parcours-photo-source-badge`;
                badge.dataset.source = match.source;
                badge.setAttribute('aria-hidden', 'true');
                cell.append(badge);
            }
            if (photo.hidden) {
                const badge = document.createElement('i');
                badge.className = 'ti ti-eye-off parcours-photo-hidden-badge';
                badge.setAttribute('aria-hidden', 'true');
                cell.append(badge);
            }
            if (photo.favorite) {
                const badge = document.createElement('i');
                badge.className = 'ti ti-star-filled parcours-photo-favorite-badge';
                badge.setAttribute('aria-hidden', 'true');
                cell.append(badge);
            }
            if (selected) {
                const badge = document.createElement('i');
                badge.className = 'ti ti-check parcours-photo-selected-badge';
                badge.setAttribute('aria-hidden', 'true');
                cell.append(badge);
            }
            cell.addEventListener('click', (event) => clickThumb(photo.id, event));
            return cell;
        }));
        return grid;
    }

    // Clic simple : ouvre (ou referme) le détail, sélection vidée. Ctrl /
    // Cmd + clic : ajoute ou retire la photo — la photo dont le détail était
    // ouvert entre dans la sélection. Maj + clic : la plage depuis le dernier
    // clic, ajoutée.
    function clickThumb(id, event) {
        if (muteClick) return;
        cancelPick();
        if (event.shiftKey && selectAnchor !== null && gridOrder.includes(selectAnchor)) {
            const a = gridOrder.indexOf(selectAnchor);
            const b = gridOrder.indexOf(id);
            for (const i of gridOrder.slice(Math.min(a, b), Math.max(a, b) + 1)) selectedIds.add(i);
            photoDetailId = null;
        } else if (event.ctrlKey || event.metaKey || event.shiftKey) {
            if (!selectedIds.size && photoDetailId !== null && photoDetailId !== id) selectedIds.add(photoDetailId);
            if (selectedIds.has(id)) selectedIds.delete(id);
            else selectedIds.add(id);
            selectAnchor = id;
            photoDetailId = null;
        } else {
            selectedIds.clear();
            selectAnchor = id;
            photoDetailId = photoDetailId === id ? null : id;
        }
        render();
        // Détail ouvert sous la vignette : amené en vue s'il dépasse.
        if (photoDetailId !== null) {
            requestAnimationFrame(() => el('parcoursPhotoDetail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
        }
    }

    // Barre des photos sélectionnées : rattacher à une étape, masquer,
    // montrer, supprimer — une requête pour toutes, tout ou rien.
    function renderBulk() {
        const box = el('parcoursPhotoBulk');
        if (!box) return;
        box.hidden = selectedIds.size === 0;
        if (box.hidden) {
            box.replaceChildren();
            return;
        }
        const chosen = [...selectedIds].map(photoById).filter(Boolean);
        const n = chosen.length;
        const count = document.createElement('span');
        count.className = 'small fw-medium';
        count.textContent = n === 1 ? t('1 photo sélectionnée') : t('${n} photos sélectionnées', { n });

        const select = document.createElement('select');
        select.className = 'form-select form-select-sm w-auto parcours-photo-bulk-stop';
        select.setAttribute('aria-label', t('Rattacher les photos sélectionnées à une étape'));
        const prompt = document.createElement('option');
        prompt.value = '__';
        prompt.textContent = t('Rattacher à…');
        prompt.disabled = true;
        const auto = document.createElement('option');
        auto.value = '';
        auto.textContent = t('Automatique');
        select.append(prompt, auto);
        appendStopOptions(select);
        select.value = '__';
        select.addEventListener('change', () => {
            if (select.value !== '__') patchSelection({ stopKey: select.value || null });
        });
        const pick = pickButton(selectedIds, 'parcours-photo-bulk-pick');

        const hide = deps.button('btn btn-sm btn-outline-secondary parcours-photo-bulk-hide', 'ti-eye-off',
            t('Masquer les photos sélectionnées dans la vidéo'), { text: t('Masquer') });
        hide.disabled = chosen.every((photo) => photo.hidden);
        hide.addEventListener('click', () => patchSelection({ hidden: true }));
        const show = deps.button('btn btn-sm btn-outline-secondary parcours-photo-bulk-show', 'ti-eye',
            t('Montrer les photos sélectionnées dans la vidéo'), { text: t('Montrer') });
        show.disabled = chosen.every((photo) => !photo.hidden);
        show.addEventListener('click', () => patchSelection({ hidden: false }));
        // Favorites : retirer si toutes le sont déjà, sinon les y mettre.
        const allFavorite = chosen.every((photo) => photo.favorite);
        const favorite = deps.button('btn btn-sm btn-outline-secondary parcours-photo-bulk-favorite',
            allFavorite ? 'ti-star' : 'ti-star-filled',
            allFavorite ? t('Retirer les photos sélectionnées des favorites') : t('Mettre les photos sélectionnées en favorites'),
            { text: allFavorite ? t('Retirer des favorites') : t('Favorites') });
        favorite.addEventListener('click', () => patchSelection({ favorite: !allFavorite }));
        const remove = deps.button('btn btn-sm btn-outline-danger parcours-photo-bulk-delete', 'ti-trash',
            t('Supprimer les photos sélectionnées'), { text: t('Supprimer') });
        remove.addEventListener('click', () => {
            showConfirmation(
                n === 1 ? t('Supprimer la photo sélectionnée du parcours ?') : t('Supprimer les ${n} photos sélectionnées du parcours ?', { n }),
                t('Supprimer les photos'),
                () => deleteSelection(),
                null,
                { danger: true, confirmText: t('Supprimer') },
            );
        });
        const clear = deps.button('btn btn-sm btn-link parcours-photo-bulk-clear', 'ti-x', t('Désélectionner'),
            { text: t('Désélectionner') });
        clear.addEventListener('click', () => {
            cancelPick();
            selectedIds.clear();
            render();
        });
        box.replaceChildren(count, select, pick, favorite, hide, show, remove, clear);
    }

    function patchSelection(changes) {
        return patchPhotos([...selectedIds], changes);
    }

    // Plusieurs photos d'un coup (une requête, tout ou rien).
    async function patchPhotos(ids, changes) {
        const pid = s().selectedId;
        if (!pid || !ids.length) return;
        if (deps.adjustmentsLocked()) {
            render();
            return;
        }
        try {
            const payload = await deps.fetchJson(`/api/parcours/${pid}/photos`, {
                method: 'PATCH', body: JSON.stringify({ ids, changes }),
            });
            deps.receiveAdjustments(payload, pid);
        } catch (error) {
            showToast(error.message, 'error');
            render();
        }
    }

    async function deleteSelection() {
        const pid = s().selectedId;
        if (!pid || !selectedIds.size || deps.adjustmentsLocked()) return;
        const ids = [...selectedIds];
        try {
            const payload = await deps.fetchJson(`/api/parcours/${pid}/photos/delete`, {
                method: 'POST', body: JSON.stringify({ ids }),
            });
            for (const id of ids) {
                deps.evictPhotoImages(id);
                selectedIds.delete(id);
            }
            if (ids.includes(photoDetailId)) photoDetailId = null;
            if (ids.includes(cropDraft?.id)) {
                clearTimeout(cropTimer);
                cropDraft = null;
            }
            deps.receiveAdjustments(payload, pid);
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    // Options des étapes (bases exclues), groupées par journée.
    function appendStopOptions(select) {
        for (const day of s().ordered?.days || []) {
            const group = document.createElement('optgroup');
            group.label = formatDay(day.date, { weekday: 'short', day: 'numeric', month: 'short' });
            for (const stop of day.stops) {
                if (isDerivedStop(stop)) continue;
                const opt = document.createElement('option');
                opt.value = stop.key;
                opt.textContent = stopRef(stop);
                group.append(opt);
            }
            if (group.children.length) select.append(group);
        }
    }

    // Photos géolocalisées hors de toute étape (lot 10) : un lieu proposé par
    // endroit, créé d'un clic (nom facultatif) ; ses photos s'y rattachent.
    function renderPhotoPlaces(ordered) {
        const { inputs, photoMatches } = s();
        const box = el('parcoursPhotoPlaces');
        const list = el('parcoursPhotoPlaceList');
        if (!box || !list) return;
        const dates = new Set((ordered?.days || []).map((day) => day.date));
        // Photos d'appareil situées par la trace comprises.
        const placed = withTrackPositions(inputs?.photos || [], s().photoPositions);
        const places = suggestPhotoPlaces(placed, photoMatches, cameraOffsets(inputs?.cameras), { dates });
        placePhotoIds = new Set(places.flatMap((place) => place.photoIds));
        box.hidden = places.length === 0;
        const hint = el('parcoursPhotoPlacesHint');
        if (hint) {
            hint.textContent = deps.getPhotoDisplay().en_route
                ? t('Prises loin de toute étape, elles sont montrées en chemin. Faites de chaque endroit un lieu du parcours pour qu’il devienne une étape.')
                : t("Prises loin de toute étape, elles ne sont pas montrées dans la vidéo. Faites de chaque endroit un lieu du parcours : ses photos s'y rattacheront.");
        }
        const title = el('parcoursPhotoPlacesTitle');
        if (title) {
            const n = places.reduce((sum, place) => sum + place.photoIds.length, 0);
            title.textContent = n === 1 ? t('1 photo hors des étapes') : t('${n} photos hors des étapes', { n });
        }
        list.replaceChildren(...places.map((place) => {
            const row = document.createElement('div');
            row.className = 'parcours-photo-place d-flex align-items-center gap-2 flex-wrap';
            row.dataset.photoIds = place.photoIds.join(',');
            const thumbs = document.createElement('div');
            thumbs.className = 'parcours-photo-place-thumbs';
            for (const id of place.photoIds.slice(0, 3)) {
                const photo = photoById(id);
                if (!photo) continue;
                const img = document.createElement('img');
                img.src = photoUrl(photo, true);
                img.alt = photo.name || '';
                img.loading = 'lazy';
                thumbs.append(img);
            }
            const text = document.createElement('div');
            text.className = 'small flex-grow-1';
            const count = place.photoIds.length === 1 ? t('1 photo') : t('${n} photos', { n: place.photoIds.length });
            text.textContent = [
                count,
                formatDay(place.date, { weekday: 'short', day: 'numeric', month: 'short' }),
                minutesToTime(place.minutes),
            ].filter(Boolean).join(' · ');
            const name = document.createElement('input');
            name.type = 'text';
            name.maxLength = 80;
            name.className = 'form-control form-control-sm parcours-photo-place-name';
            name.placeholder = t('Nom du lieu (facultatif)');
            name.setAttribute('aria-label', t('Nom du lieu'));
            const create = deps.button('btn btn-sm btn-outline-primary parcours-photo-place-create', 'ti-map-pin-plus',
                t('Créer ce lieu'), { text: t('Créer ce lieu') });
            create.addEventListener('click', async () => {
                create.disabled = true;
                const ok = await deps.createPlace({
                    kind: KIND_PLACE,
                    name: name.value,
                    lat: place.lat,
                    lon: place.lon,
                    date: place.date,
                    time: minutesToTime(place.minutes) || null,
                });
                if (!ok) create.disabled = false;
            });
            row.append(thumbs, text, name, create);
            return row;
        }));
    }

    function renderPhotoDetail() {
        const { inputs, ordered, photoMatches, timeline } = s();
        const box = el('parcoursPhotoDetail');
        if (!box) return;
        const photo = photoById(photoDetailId);
        box.hidden = !photo;
        placeDetail();
        if (!photo) {
            deps.setPhotoFocus?.(null);
            return;
        }
        const match = photoMatches.get(photo.id);
        const offsets = cameraOffsets(inputs.cameras);
        const clock = photoClock(photo, offsets);
        const onTrack = s().photoPositions?.has(photo.id);
        // Sur le plan : anneau sur son étape, repère à l'endroit de la prise
        // de vue (EXIF ou trace), trait entre les deux.
        const placed = withTrackPositions([photo], s().photoPositions)[0];
        deps.setPhotoFocus?.({
            id: photo.id,
            stopKey: match?.key || null,
            lon: hasPosition(placed) ? placed.lon : null,
            lat: hasPosition(placed) ? placed.lat : null,
        });
        const info = el('parcoursPhotoInfo');
        if (info) {
            info.textContent = [
                photo.name,
                clock ? `${formatDay(clock.date, { day: 'numeric', month: 'short' })} ${minutesToTime(clock.minutes)}` : t('sans heure'),
                hasPosition(photo) ? t('géolocalisée') : onTrack ? t('située par la trace GPS') : t('sans position'),
                cameraName(photo),
            ].filter(Boolean).join(' · ');
        }

        const label = document.createElement('label');
        label.className = 'small';
        label.textContent = t('Étape');
        const select = document.createElement('select');
        select.className = 'form-select form-select-sm w-auto parcours-photo-stop';
        label.htmlFor = select.id = 'parcoursPhotoStop';
        const auto = document.createElement('option');
        auto.value = '';
        // Étape choisie à la main puis retirée du parcours : gardée en
        // option (sélectionnée) tant que la photo l'attend ; « Automatique »
        // l'oublie.
        const autoMatch = photo.stopKey && !match?.lostKey ? null : match;
        auto.textContent = autoMatch?.key ? t('Automatique : ${label}', { label: matchLabel(autoMatch, deps.stopByKey(autoMatch.key)) }) : t('Automatique');
        select.append(auto);
        if (match?.lostKey) {
            const lost = document.createElement('option');
            lost.value = match.lostKey;
            lost.textContent = t('Étape retirée du parcours');
            select.append(lost);
        }
        appendStopOptions(select);
        select.value = photo.stopKey || '';
        select.addEventListener('change', () => linkPhoto(photo.id, select.value || null));
        const linkRow = [label, select, pickButton([photo.id], 'parcours-photo-pick')];
        // Ordre dans son étape (celui de la lecture) : un cran avant ou après
        // — comme un glisser de la vignette dans sa section.
        const section = match?.key ? stopSection(match.key) : null;
        const order = section ? sectionIds(section) : [];
        const rank = order.indexOf(photo.id);
        if (order.length > 1 && rank >= 0) {
            const box = document.createElement('div');
            box.className = 'parcours-photo-order d-flex align-items-center gap-1 w-100';
            const name = document.createElement('span');
            name.className = 'small text-muted me-1';
            name.textContent = t('Ordre dans l’étape');
            const prev = deps.button('btn btn-sm btn-outline-secondary parcours-photo-move-prev', 'ti-arrow-left',
                t('Montrer cette photo plus tôt dans son étape'));
            prev.disabled = rank === 0;
            prev.addEventListener('click', () => movePhoto(photo.id, -1));
            const where = document.createElement('span');
            where.className = 'small parcours-photo-rank';
            where.textContent = `${rank + 1} / ${order.length}`;
            const next = deps.button('btn btn-sm btn-outline-secondary parcours-photo-move-next', 'ti-arrow-right',
                t('Montrer cette photo plus tard dans son étape'));
            next.disabled = rank === order.length - 1;
            next.addEventListener('click', () => movePhoto(photo.id, 1));
            box.append(name, prev, where, next);
            linkRow.push(box);
        }
        const hint = (className, text) => {
            const node = document.createElement('div');
            node.className = `form-hint text-muted w-100 ${className}`;
            node.textContent = text;
            linkRow.push(node);
        };
        if (match?.lostKey) {
            hint('parcours-photo-lost', t('L’étape choisie pour cette photo a été retirée du parcours : la photo suit le rattachement automatique, et retrouvera son étape si elle revient.'));
        }
        // Rattachée à rien : pourquoi, et l'étape la plus proche en un clic.
        if (!match?.key) {
            const why = explainUnlinked(ordered, placed, offsets);
            const near = why.suggestion ? deps.stopByKey(why.suggestion.key) : null;
            const text = unlinkedText(why, near, clock, placePhotoIds.has(photo.id));
            if (text) hint('parcours-photo-unlinked', text);
            const proposal = !hasPosition(photo) ? pendingOffsetSuggestion(cameraKey(photo)) : null;
            if (proposal) {
                hint('parcours-photo-offset-hint', t('Un recalage de ${offset} est proposé pour cet appareil, plus haut : il rattacherait ${after} de ses ${total} photos.', {
                    offset: formatOffset(proposal.offsetMinutes), after: proposal.after, total: proposal.total,
                }));
            }
            if (near) {
                const suggest = deps.button('btn btn-sm btn-outline-primary parcours-photo-suggest', 'ti-link',
                    t('Rattacher cette photo à l’étape proposée'),
                    { text: t('Rattacher à ${stop}', { stop: stopRef(near) }) });
                suggest.dataset.stopKey = near.key;
                suggest.addEventListener('click', () => linkPhoto(photo.id, near.key));
                linkRow.push(suggest);
            }
        }
        // Sans GPS, avec une trace : ce qui manque pour l'y situer.
        if (!hasPosition(photo) && !onTrack && clock && (inputs.tracks || []).length) {
            hint('parcours-photo-track-hint',
                t('Prise hors des heures couvertes par les traces GPS du parcours : elle n’y est pas située. Si l’horloge de l’appareil est décalée, recalez-la.'));
        }
        el('parcoursPhotoLinkRow')?.replaceChildren(...linkRow);

        const shown = el('parcoursPhotoShown');
        if (shown) shown.checked = !photo.hidden;
        const favorite = el('parcoursPhotoFavorite');
        if (favorite) favorite.checked = !!photo.favorite;
        const caption = el('parcoursPhotoCaption');
        if (caption && document.activeElement !== caption) caption.value = photo.caption || '';
        const crop = cropOf(photo);
        const aspect = el('parcoursPhotoAspect');
        if (aspect) aspect.value = crop.aspect;
        const zoom = el('parcoursPhotoZoom');
        if (zoom) zoom.value = String(crop.zoom);
        renderCropPicker(photo);

        const actions = [];
        const stop = match?.key ? deps.stopByKey(match.key) : null;
        const offset = !hasPosition(photo) ? calibrationOffset(photo, stop, ordered?.days) : null;
        if (offset !== null) {
            const calibrate = deps.button('btn btn-sm btn-outline-primary parcours-photo-calibrate', 'ti-clock',
                t('Caler l’horloge de l’appareil sur cette étape'),
                { text: t('Caler l’horloge sur l’étape (${offset})', { offset: formatOffset(offset) }) });
            calibrate.addEventListener('click', () => setCameraOffset(cameraKey(photo), offset));
            actions.push(calibrate);
        }
        // Recalage sur une photo prise au même moment par un autre appareil.
        const candidates = !hasPosition(photo) && clock
            ? pairCandidates(inputs.photos, photo, offsets) : [];
        if (candidates.length) {
            const pair = deps.button('btn btn-sm btn-outline-primary parcours-photo-pair-open', 'ti-clock',
                t('Caler l’horloge de l’appareil sur une photo prise au même moment'),
                { text: t('Caler sur une autre photo') });
            pair.setAttribute('aria-expanded', String(pairFor === photo.id));
            pair.setAttribute('aria-controls', 'parcoursPhotoPair');
            pair.addEventListener('click', () => {
                pairFor = pairFor === photo.id ? null : photo.id;
                pairRef = null;
                renderPhotoDetail();
            });
            actions.push(pair);
        }
        renderPair(photo, pairFor === photo.id ? candidates : [], offsets);
        if (timeline && photoSlots(timeline).some((slot) => slot.photoId === photo.id)) {
            const show = deps.button('btn btn-sm btn-outline-secondary parcours-photo-preview', 'ti-eye',
                t('Ouvrir l’aperçu en pause sur cette photo'), { text: t('Voir sur la carte') });
            show.addEventListener('click', () => deps.previewPhoto(photo.id));
            actions.push(show);
        }
        const remove = deps.button('btn btn-sm btn-outline-danger parcours-photo-delete', 'ti-trash', t('Supprimer la photo'),
            { text: t('Supprimer la photo') });
        remove.addEventListener('click', () => {
            showConfirmation(
                t('Supprimer la photo sélectionnée du parcours ?'),
                t('Supprimer la photo'),
                () => deletePhoto(photo.id),
                null,
                { danger: true, confirmText: t('Supprimer') },
            );
        });
        actions.push(remove);
        el('parcoursPhotoActions')?.replaceChildren(...actions);
    }

    // Sélecteur de la photo de référence (recalage par une paire) : les
    // candidates les plus proches en heure d'abord, puis le décalage qui en
    // découle, appliqué à l'appareil d'un clic.
    function renderPair(photo, candidates, offsets) {
        const box = el('parcoursPhotoPair');
        if (!box) return;
        box.hidden = candidates.length === 0;
        if (box.hidden) {
            box.replaceChildren();
            return;
        }
        const intro = document.createElement('div');
        intro.className = 'form-hint text-muted mb-1';
        intro.textContent = t('Choisissez une photo prise au même moment par un téléphone ou par un appareil déjà recalé :');
        const grid = document.createElement('div');
        grid.className = 'parcours-photo-pair-grid';
        grid.setAttribute('role', 'group');
        grid.setAttribute('aria-label', t('Photos de référence'));
        for (const ref of candidates) {
            const refClock = photoClock(ref, offsets);
            const when = `${formatDay(refClock.date, { day: 'numeric', month: 'short' })} ${minutesToTime(refClock.minutes)}`;
            const option = document.createElement('button');
            option.type = 'button';
            option.className = 'parcours-photo-pair-option';
            option.dataset.photoId = String(ref.id);
            option.setAttribute('aria-pressed', String(pairRef === ref.id));
            option.title = [ref.name, cameraName(ref), when].filter(Boolean).join(' — ');
            const img = document.createElement('img');
            img.src = photoUrl(ref, true);
            img.alt = ref.name || '';
            img.loading = 'lazy';
            const label = document.createElement('span');
            label.textContent = when;
            option.append(img, label);
            option.addEventListener('click', () => {
                pairRef = ref.id;
                renderPair(photo, candidates, offsets);
            });
            grid.append(option);
        }
        const footer = document.createElement('div');
        footer.className = 'd-flex align-items-center gap-2 flex-wrap mt-2';
        const ref = candidates.find((c) => c.id === pairRef);
        const offset = ref ? pairOffset(photo, ref, offsets) : null;
        if (offset !== null) {
            const result = document.createElement('span');
            result.className = 'small fw-medium parcours-photo-pair-result';
            result.textContent = t('Décalage de ${camera} : ${offset}', { camera: deviceName(photo), offset: formatOffset(offset) });
            const apply = deps.button('btn btn-sm btn-primary parcours-photo-pair-apply', 'ti-check',
                t('Recaler l’horloge'), { text: t('Recaler l’horloge') });
            apply.addEventListener('click', () => {
                pairFor = null;
                pairRef = null;
                setCameraOffset(cameraKey(photo), offset);
            });
            footer.append(result, apply);
        }
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-sm btn-link parcours-photo-pair-cancel';
        cancel.textContent = t('Annuler');
        cancel.addEventListener('click', () => {
            pairFor = null;
            pairRef = null;
            renderPhotoDetail();
        });
        footer.append(cancel);
        box.replaceChildren(intro, grid, footer);
    }

    // Sélecteur du cadrage : la photo entière, la fenêtre gardée par-dessus
    // (le reste assombri). `draft` : cadrage en cours de geste, pas encore
    // confié au brouillon (cropOf).
    function renderCropPicker(photo, draft = null) {
        const picker = el('parcoursPhotoCropPicker');
        const img = el('parcoursPhotoCropImage');
        const frame = el('parcoursPhotoCropWindow');
        if (!picker || !img || !frame) return;
        const url = photoUrl(photo, true);
        if (img.dataset.src !== url) {
            img.dataset.src = url;
            const known = photo.width > 0 && photo.height > 0;
            picker.style.aspectRatio = known ? `${photo.width} / ${photo.height}` : '';
            // Portrait : plafonné en hauteur, comme le paysage l'est en largeur.
            picker.style.maxWidth = known && photo.height > photo.width ? `${Math.round((240 * photo.width) / photo.height)}px` : '';
            img.src = url;
        }
        const crop = cropOf(photo, draft);
        const natural = { width: photo.width || 1, height: photo.height || 1 };
        const rect = photoCropRect(natural, crop);
        frame.style.left = `${(rect.x / natural.width) * 100}%`;
        frame.style.top = `${(rect.y / natural.height) * 100}%`;
        frame.style.width = `${(rect.width / natural.width) * 100}%`;
        frame.style.height = `${(rect.height / natural.height) * 100}%`;
        const full = isFullFrame(crop);
        picker.classList.toggle('is-full', full);
        const hint = el('parcoursPhotoCropHint');
        if (hint) {
            hint.textContent = full
                ? t('Photo entière : choisissez un cadrage ou un zoom pour n’en garder qu’une partie.')
                : t('Glissez sur la photo pour choisir la partie gardée.');
        }
        const zoomValue = el('parcoursPhotoZoomValue');
        if (zoomValue) zoomValue.textContent = `${Math.round(crop.zoom)} %`;
    }

    // --- Réglages d'affichage des photos (lot 9) ---------------------------------

    function renderPhotoDisplay() {
        const photoDisplay = deps.getPhotoDisplay();
        for (const [key, id] of Object.entries(PHOTO_DISPLAY_FIELDS)) {
            const field = el(id);
            if (field) field.value = photoDisplay[key];
        }
        for (const [key, id] of Object.entries(PHOTO_DISPLAY_FLAGS)) {
            const field = el(id);
            if (field) field.checked = photoDisplay[key];
        }
        const size = el('parcoursPhotoSize');
        if (size) size.value = String(photoDisplay.size);
        const sizeValue = el('parcoursPhotoSizeValue');
        if (sizeValue) sizeValue.textContent = `${photoDisplay.size} px`;
        const pinSize = el('parcoursPhotoPinSize');
        if (pinSize) pinSize.value = String(photoDisplay.pin_size);
        const pinSizeValue = el('parcoursPhotoPinSizeValue');
        if (pinSizeValue) pinSizeValue.textContent = `${photoDisplay.pin_size} px`;
        const duration = el('parcoursPhotoDuration');
        if (duration && document.activeElement !== duration) duration.value = String(photoDisplay.duration);
        const max = el('parcoursPhotoMaxPerStop');
        if (max && document.activeElement !== max) max.value = String(photoDisplay.max_per_stop);
        const caption = el('parcoursPhotoCaptionTemplate');
        if (caption && document.activeElement !== caption) caption.value = photoDisplay.caption;
        // Réglages propres à chaque placement.
        const layout = photoDisplay.layout;
        const show = (id, visible) => {
            const row = el(id);
            if (row) row.hidden = !visible;
        };
        show('parcoursPhotoSideRow', layout === 'stop');
        show('parcoursPhotoAnchorRow', layout === 'fixed');
        show('parcoursPhotoStripEdgeRow', layout === 'strip');
        show('parcoursPhotoStripResetRow', layout === 'strip');
        show('parcoursPhotoStripAllRow', layout === 'strip');
        // Bande complète : la journée en cours au lieu d'une bande vidée, et
        // pas d'effet d'apparition (la photo sort de sa case).
        const stripAll = layout === 'strip' && photoDisplay.strip_all;
        show('parcoursPhotoStripResetGrow', !stripAll);
        show('parcoursPhotoStripResetAll', stripAll);
        show('parcoursPhotoEffectRow', !stripAll);
        show('parcoursPhotoLeaderRow', layout === 'stop' || layout === 'fixed');
        show('parcoursPhotoStackRow', layout === 'stop' || layout === 'fixed');
        show('parcoursPhotoPinRow', layout === 'stop' || layout === 'fixed');
        show('parcoursPhotoPinSizeRow', (layout === 'stop' || layout === 'fixed') && photoDisplay.pin);
        // Parcours ouvert sans photo : les réglages ne peuvent rien montrer,
        // ils sont verrouillés (le hint #parcoursPhotoDisplayEmpty l'annonce).
        // Sans parcours ouvert, ils écrivent le défaut global — usage
        // légitime, la colonne reste active.
        const { inputs, timeline } = s();
        const locked = !!inputs && !(inputs.photos || []).length;
        const emptyHint = el('parcoursPhotoDisplayEmpty');
        if (emptyHint) emptyHint.hidden = !locked;
        const fields = el('parcoursPhotoDisplayFields');
        if (fields) fields.disabled = locked || layout === PHOTO_LAYOUT_NONE;
        const layoutSelect = el('parcoursPhotoLayout');
        if (layoutSelect) layoutSelect.disabled = locked;
        const preview = el('btnParcoursPhotoPreview');
        if (preview) preview.disabled = layout === PHOTO_LAYOUT_NONE || !timeline || photoSlots(timeline).length === 0;
        // Styles tout faits : celui que les réglages reproduisent est pressé.
        const preset = photoDisplayPreset(photoDisplay);
        document.querySelectorAll('[data-photo-preset]').forEach((button) => {
            button.setAttribute('aria-pressed', String(button.dataset.photoPreset === preset));
            button.disabled = locked || layout === PHOTO_LAYOUT_NONE;
        });
        renderPhotoDisplayScope();
        const auto = el('parcoursPhotoAutoPreview');
        if (auto) {
            auto.checked = autoPreviewEnabled();
            auto.disabled = locked;
        }
    }

    // Temps d'écran des photos (section « Temps d'écran ») : combien de
    // photos la vidéo montre, et leur part de sa durée — au rythme courant.
    function renderPhotoTime() {
        const box = el('parcoursPhotoTimeSummary');
        if (!box) return;
        const { timeline } = s();
        const { count, quanta, totalQ } = timeline ? photoScreenTime(timeline) : { count: 0, quanta: 0, totalQ: 0 };
        if (!count) {
            box.textContent = t('Aucune photo dans la vidéo.');
            return;
        }
        const ms = Number(deps.msPerQuantum?.()) || 100;
        const photos = formatDurationHuman(quanta * ms);
        const total = formatDurationHuman(totalQ * ms);
        box.textContent = count === 1
            ? t('1 photo montrée : ${photos} sur ${total} de vidéo.', { photos, total })
            : t('${n} photos montrées : ${photos} sur ${total} de vidéo.', { n: count, photos, total });
    }

    // Portée des réglages : le bandeau n'apparaît que quand le parcours
    // ouvert a ses propres réglages (avec les deux actions) — son apparition
    // signale la surcharge, le lien de retour au défaut est là. L'état par
    // défaut (parcours qui suit le défaut, ou aucun parcours ouvert) ne
    // montre rien : la pastille « Parcours » du titre porte le modèle.
    function renderPhotoDisplayScope() {
        const scope = deps.photoDisplayScope?.() || { parcours: false, custom: false };
        const box = el('parcoursPhotoDisplayScope');
        const text = el('parcoursPhotoDisplayScopeText');
        if (box) {
            box.classList.toggle('is-custom', scope.custom);
            box.hidden = !scope.custom;
        }
        if (text && scope.custom) text.textContent = t('Réglages propres à ce parcours.');
        const reset = el('btnParcoursPhotoDisplayReset');
        const makeDefault = el('btnParcoursPhotoDisplayDefault');
        if (reset) reset.hidden = !scope.custom;
        if (makeDefault) makeDefault.hidden = !scope.custom;
    }

    // « Montrer chaque réglage sur la carte » : préférence de l'écran (rien
    // d'enregistré côté serveur), cochée par défaut.
    const AUTO_PREVIEW_KEY = 'parcoursPhotoAutoPreview';
    function autoPreviewEnabled() {
        try {
            return localStorage.getItem(AUTO_PREVIEW_KEY) !== '0';
        } catch {
            return true;
        }
    }

    // Photo à montrer après un réglage : celle à l'écran en pause, sinon
    // celle du détail si la lecture la montre, sinon la première.
    function previewTarget() {
        const { timeline } = s();
        const slots = timeline ? photoSlots(timeline) : [];
        const has = (id) => id != null && slots.some((slot) => slot.photoId === id);
        const onScreen = deps.previewState?.() === 'paused' ? deps.shownPhotoId?.() : null;
        if (has(onScreen)) return onScreen;
        if (has(photoDetailId)) return photoDetailId;
        return slots[0]?.photoId ?? null;
    }

    // Réglage appliqué (valeur effective `next`, précédente `before`) :
    // contrôles, chronologie (la durée, le plafond, son dépassement, les
    // photos en chemin et « aucune photo » la changent), aperçu.
    function applyPhotoDisplayChange(before, next) {
        renderPhotoDisplay();
        const target = previewTarget();
        const timing = before.duration !== next.duration
            || before.max_per_stop !== next.max_per_stop
            || before.overflow !== next.overflow
            || before.en_route !== next.en_route
            || before.day_recap !== next.day_recap
            || (before.layout === PHOTO_LAYOUT_NONE) !== (next.layout === PHOTO_LAYOUT_NONE);
        let reopened = false;
        if (timing) {
            // En pause (aperçu ouvert pour régler) : reconstruit tout de suite
            // et rouvert sur la même photo. En pleine lecture ou en
            // enregistrement : à la fin, comme le rythme.
            if (deps.previewState?.() === 'paused' && deps.reopenPausedAt?.(target)) {
                reopened = true;
            } else if (deps.clockRunning()) {
                deps.deferTimeline();
                showToast(t("Le réglage s'appliquera à la fin de l'animation."), 'info', t('Parcours'));
            } else {
                deps.applyTimeline();
            }
        }
        renderPhotoTime();
        deps.getMap()?.render();
        if (!reopened) autoPreview(target);
    }

    // Aperçu automatique : au repos, ouvre la pause sur la photo visée ; en
    // pause sans photo à l'écran, y saute. Jamais en lecture.
    function autoPreview(target) {
        if (!autoPreviewEnabled() || target == null) return;
        if (deps.getPhotoDisplay().layout === PHOTO_LAYOUT_NONE) return;
        const state = deps.previewState?.();
        if (state === 'idle' || (state === 'paused' && deps.shownPhotoId?.() == null)) {
            deps.previewPhoto(target);
        }
    }

    function bindPhotoDisplay() {
        renderPhotoDisplay();
        // Écrit dans le parcours ouvert (ou le défaut sans parcours ouvert,
        // cf. savePhotoDisplay de parcours_data.js).
        const save = (patch) => {
            const before = deps.getPhotoDisplay();
            const next = normalizePhotoDisplay({ ...before, ...patch });
            deps.savePhotoDisplay(patch, next);
            applyPhotoDisplayChange(before, next);
        };
        document.querySelectorAll('[data-photo-preset]').forEach((button) => {
            button.addEventListener('click', () => {
                const preset = PHOTO_DISPLAY_PRESETS[button.dataset.photoPreset];
                if (preset) save({ ...preset });
            });
        });
        el('btnParcoursPhotoDisplayReset')?.addEventListener('click', () => {
            const before = deps.getPhotoDisplay();
            applyPhotoDisplayChange(before, deps.resetPhotoDisplay());
        });
        el('btnParcoursPhotoDisplayDefault')?.addEventListener('click', () => {
            Promise.resolve(deps.makePhotoDisplayDefault()).then((ok) => {
                if (ok !== false) showToast(t('Ces réglages sont désormais ceux par défaut des parcours.'), 'success', t('Parcours'));
            });
            renderPhotoDisplayScope();
        });
        el('parcoursPhotoAutoPreview')?.addEventListener('change', (event) => {
            try {
                localStorage.setItem(AUTO_PREVIEW_KEY, event.target.checked ? '1' : '0');
            } catch {
                // Stockage indisponible : le choix vaut pour la session.
            }
            if (event.target.checked) autoPreview(previewTarget());
        });
        for (const [key, id] of Object.entries(PHOTO_DISPLAY_FIELDS)) {
            el(id)?.addEventListener('change', (event) => save({ [key]: event.target.value }));
        }
        for (const [key, id] of Object.entries(PHOTO_DISPLAY_FLAGS)) {
            el(id)?.addEventListener('change', (event) => save({ [key]: event.target.checked }));
        }
        const size = el('parcoursPhotoSize');
        size?.addEventListener('input', () => {
            // Glisser : aperçu immédiat, enregistré au relâchement.
            deps.setPhotoDisplay(normalizePhotoDisplay({ ...deps.getPhotoDisplay(), size: Number(size.value) }));
            const photoDisplay = deps.getPhotoDisplay();
            const sizeValue = el('parcoursPhotoSizeValue');
            if (sizeValue) sizeValue.textContent = `${photoDisplay.size} px`;
            deps.getMap()?.render();
        });
        size?.addEventListener('change', () => save({ size: Number(size.value) }));
        const pinSize = el('parcoursPhotoPinSize');
        pinSize?.addEventListener('input', () => {
            deps.setPhotoDisplay(normalizePhotoDisplay({ ...deps.getPhotoDisplay(), pin_size: Number(pinSize.value) }));
            const photoDisplay = deps.getPhotoDisplay();
            const value = el('parcoursPhotoPinSizeValue');
            if (value) value.textContent = `${photoDisplay.pin_size} px`;
            deps.getMap()?.render();
        });
        pinSize?.addEventListener('change', () => save({ pin_size: Number(pinSize.value) }));
        el('parcoursPhotoDuration')?.addEventListener('change', (event) => save({ duration: Number(event.target.value) }));
        el('parcoursPhotoMaxPerStop')?.addEventListener('change', (event) => save({ max_per_stop: Number(event.target.value) }));
        el('parcoursPhotoCaptionTemplate')?.addEventListener('change', (event) => save({ caption: event.target.value }));
        el('btnParcoursPhotoPreview')?.addEventListener('click', () => {
            const { timeline } = s();
            const first = timeline ? photoSlots(timeline)[0] : null;
            if (first) deps.previewPhoto(first.photoId);
        });
    }

    function bindPhotoDetail() {
        const current = () => photoById(photoDetailId);
        el('parcoursPhotoShown')?.addEventListener('change', (event) => {
            const photo = current();
            if (photo) patchPhoto(photo.id, { hidden: !event.target.checked });
        });
        el('parcoursPhotoFavorite')?.addEventListener('change', (event) => {
            const photo = current();
            if (photo) patchPhoto(photo.id, { favorite: event.target.checked });
        });
        el('parcoursPhotoCaption')?.addEventListener('change', (event) => {
            const photo = current();
            const value = event.target.value.trim();
            if (photo && value !== (photo.caption || '')) patchPhoto(photo.id, { caption: value });
        });
        // Proportions, zoom et point focal passent tous par le brouillon :
        // leurs envois se suivent dans l'ordre des gestes.
        el('parcoursPhotoAspect')?.addEventListener('change', (event) => {
            const photo = current();
            if (photo) saveCrop(photo.id, { aspect: event.target.value });
        });
        const zoom = el('parcoursPhotoZoom');
        zoom?.addEventListener('input', () => {
            const photo = current();
            if (photo) renderCropPicker(photo, { zoom: Number(zoom.value) });
        });
        zoom?.addEventListener('change', () => {
            const photo = current();
            const value = Math.round(Number(zoom.value));
            if (photo && value >= PHOTO_ZOOM_RANGE[0] && value <= PHOTO_ZOOM_RANGE[1]) saveCrop(photo.id, { zoom: value });
        });

        // Point focal : glisser (enregistré au relâchement), ou les flèches
        // (1 %, Maj = 10 %), comme le sélecteur de l'onglet Images — enregistré
        // quand la frappe s'arrête, ou à la sortie du sélecteur.
        const picker = el('parcoursPhotoCropPicker');
        if (!picker) return;
        const focusAt = (event) => {
            const rect = picker.getBoundingClientRect();
            if (!rect.width || !rect.height) return null;
            const clamp01 = (v) => Math.max(0, Math.min(1, v));
            return {
                focusX: Math.round(clamp01((event.clientX - rect.left) / rect.width) * 100),
                focusY: Math.round(clamp01((event.clientY - rect.top) / rect.height) * 100),
            };
        };
        picker.addEventListener('pointerdown', (event) => {
            const photo = current();
            if (event.button !== 0 || !photo) return;
            picker.setPointerCapture?.(event.pointerId);
            let draft = focusAt(event);
            renderCropPicker(photo, draft);
            const move = (e) => {
                if (e.pointerId !== event.pointerId) return;
                draft = focusAt(e) || draft;
                renderCropPicker(photo, draft);
            };
            const up = (e) => {
                if (e.pointerId !== event.pointerId) return;
                picker.removeEventListener('pointermove', move);
                picker.removeEventListener('pointerup', up);
                picker.removeEventListener('pointercancel', up);
                if (draft) saveCrop(photo.id, draft);
            };
            picker.addEventListener('pointermove', move);
            picker.addEventListener('pointerup', up);
            picker.addEventListener('pointercancel', up);
            event.preventDefault();
        });
        picker.addEventListener('keydown', (event) => {
            const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
            const photo = current();
            if (!dir || !photo) return;
            event.preventDefault();
            const step = event.shiftKey ? 10 : 1;
            const crop = cropOf(photo);
            const clamp = (v) => Math.max(0, Math.min(100, v));
            saveCrop(photo.id, { focusX: clamp(crop.focusX + dir[0] * step), focusY: clamp(crop.focusY + dir[1] * step) },
                CROP_SAVE_DELAY_MS);
            renderCropPicker(photo);
        });
        picker.addEventListener('blur', () => flushCrop());
    }

    function bind() {
        bindPhotoDetail();
        bindPhotoDisplay();
        // Rendu différé quand l'onglet n'est pas affiché : refait à l'ouverture.
        // La photo ouverte n'est marquée sur le plan que onglet affiché.
        const tab = document.querySelector('#mainTabs a[href="#photos"]');
        tab?.addEventListener('shown.bs.tab', () => {
            if (photosDirty) render();
            else renderPhotoDetail();
        });
        tab?.addEventListener('hidden.bs.tab', () => {
            cancelPick();
            deps.setPhotoFocus?.(null);
        });
        // Glisser une vignette : ordre de son étape, ou autre étape.
        const photosBox = el('parcoursPhotos');
        photosBox?.addEventListener('pointerdown', onPhotoPointerDown);
        photosBox?.addEventListener('dragstart', (event) => {
            if (event.target.closest?.('.parcours-photo-thumb')) event.preventDefault();
        });
        window.addEventListener('pointermove', onPhotoPointerMove, { passive: false });
        window.addEventListener('pointerup', onPhotoPointerUp);
        window.addEventListener('pointercancel', onPhotoPointerCancel);
        // Échap renonce ; le relâcher qui suit ne dépose rien et n'ouvre rien.
        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape' || !photoDrag?.moved) return;
            clearDropMark();
            photoDrag.cancelled = true;
            dragVisuals(false);
        });
        // Largeur de la grille changée (séparateur, fenêtre, onglet affiché) :
        // le nombre de vignettes par rangée aussi — le détail suit sa rangée.
        const gridBox = el('parcoursPhotos');
        if (gridBox && typeof ResizeObserver === 'function') {
            new ResizeObserver(() => {
                if (!el('parcoursPhotoDetail')?.classList.contains('is-inline')) return;
                const restoreFocus = keepDetailFocus();
                placeDetail();
                restoreFocus();
            }).observe(gridBox);
        }
        for (const btn of el('parcoursPhotoFilters')?.querySelectorAll('[data-photo-filter]') || []) {
            btn.addEventListener('click', () => {
                if (!PHOTO_FILTERS.includes(btn.dataset.photoFilter)) return;
                photoFilter = btn.dataset.photoFilter;
                render();
            });
        }
        el('btnParcoursPhotosStop')?.addEventListener('click', () => deps.uploads.cancel('photo'));
        const input = el('parcoursPhotoInput');
        el('btnParcoursAddPhotos')?.addEventListener('click', () => input?.click());
        input?.addEventListener('change', () => {
            const files = [...(input.files || [])];
            input.value = '';
            upload(files);
        });
    }

    // Ouvre le détail d'une photo depuis ailleurs (bulle d'une étape, liste
    // des étapes) : sélection vidée, filtre « Toutes » si le filtre courant
    // la cache, vignette et détail amenés en vue.
    function showPhoto(id) {
        const photo = photoById(id);
        if (!photo) return;
        selectedIds.clear();
        pairFor = null;
        photoDetailId = id;
        if (!photoInFilter(photo, s().photoMatches?.get(id), photoFilter)) photoFilter = PHOTO_FILTER_ALL;
        photosDirty = true;
        render();
        requestAnimationFrame(() => {
            el('parcoursPhotos')?.querySelector(`[data-photo-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
            el('parcoursPhotoDetail')?.scrollIntoView({ block: 'nearest' });
        });
    }

    return { bind, render, renderDisplay: renderPhotoDisplay, upload, linkPhoto, showPhoto };
}
