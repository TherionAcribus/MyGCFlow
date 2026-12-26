// Moteur des ajustements du parcours ouvert : écritures mises en file (un
// envoi à la fois, dans l'ordre des gestes), fusion locale identique à
// `parcours_store.patch_overrides`, historique Annuler/Rétablir (déplacements
// d'étapes et de lieux, éditions des champs des lieux — entrées
// `{ placeEdit, fields }` —, créations et suppressions de lieux recréés avec
// un nouvel id recollé par `remapPlaceId`), gestes de rang/journée et CRUD
// des lieux.
//
// L'état du parcours ouvert arrive par `getState()` ; `inputs` est muté en
// place (même référence que parcours_data.js). Reconstruction, liste, plan et
// chronologie sont injectés — pas d'import de parcours_data.js.
import { LEG_KEY_PREFIX, isDerivedStop, isPlaceBacked } from './parcours_reconstruct.mjs';
import { redistributeBrokenLegs } from './parcours_leg_split.mjs';

const el = (id) => document.getElementById(id);

// Champs portés par une ligne d'ajustement, avec leur valeur « vide » — même
// critère que `_override_is_empty` du serveur. Une seule table sert à la
// fusion locale, aux patchs d'annulation et au recollage des lieux.
const OVERRIDE_DEFAULTS = Object.freeze({
    rank: null,
    pinnedTime: null,
    day: null,
    excluded: false,
    legMode: null,
    visitMin: null,
    position: null,
    infoCard: null,
    via: null,
    plannedOff: null,
});
const OVERRIDE_FIELDS = Object.freeze(Object.keys(OVERRIDE_DEFAULTS));

function emptyOverridePatch(key) {
    return { key, ...OVERRIDE_DEFAULTS };
}

function overrideIsEmpty(row) {
    return OVERRIDE_FIELDS.every((field) => (
        field === 'excluded' || field === 'plannedOff' ? !row[field] : (row[field] ?? null) === null
    ));
}

// Clé d'ajustement recollée d'un lieu `oldKey` (« place:<id> ») sur
// `newKey` : la clé du lieu, celles de ses passages de base
// (« place:<id>:<date>:start ») et les deux bouts d'un trajet
// (« leg:<départ>><arrivée> »). Même règle que `_remap_place_key` du serveur.
export function remapPlaceKey(key, oldKey, newKey) {
    const side = (k) => (k === oldKey || k.startsWith(`${oldKey}:`) ? newKey + k.slice(oldKey.length) : k);
    if (typeof key !== 'string') return key;
    if (key.startsWith(LEG_KEY_PREFIX) && key.includes('>')) {
        return LEG_KEY_PREFIX + key.slice(LEG_KEY_PREFIX.length).split('>').map(side).join('>');
    }
    return side(key);
}

// deps : { getState, fetchJson, rebuild, renderStops, applyTimeline,
//          renderLayer, linkPhoto, clockRunning, showToast, t, legPaths? }
// getState() → { selectedId, inputs, ordered }
export function createParcoursAdjust(deps) {
    const s = () => deps.getState() || {};
    const { showToast, t } = deps;

    let adjustmentRevision = 0;

    function locked() {
        if (!deps.clockRunning()) return false;
        showToast(t('Arrêtez la lecture avant d’ajuster le parcours.'), 'info', t('Parcours'));
        return true;
    }

    // Les ajustements renvoyés par le serveur remplacent ceux en mémoire, puis le
    // parcours est reconstruit (pur, donc immédiat) et rejoué tel quel.
    // `forId` : parcours à qui vient la réponse — arrivée après l'ouverture d'un
    // autre parcours, elle est ignorée plutôt qu'appliquée à ses entrées.
    // Vrai si le relevé renvoyé par le serveur est identique à l'état local :
    // la réponse d'une écriture déjà fusionnée n'a alors pas à tout redessiner.
    // Les ajustements sont triés par clé (le serveur les trie, la fusion locale
    // ajoute les nouvelles lignes en fin).
    function adjustmentsMatchLocal(payload) {
        const { inputs } = s();
        if (Array.isArray(payload?.overrides)) {
            const byKey = (rows) => (rows || []).slice().sort((a, b) => String(a.key).localeCompare(String(b.key)));
            if (JSON.stringify(byKey(inputs.overrides)) !== JSON.stringify(byKey(payload.overrides))) return false;
        }
        for (const field of ['places', 'photos', 'cameras', 'tracks']) {
            if (Array.isArray(payload?.[field])
                && JSON.stringify(inputs[field] ?? null) !== JSON.stringify(payload[field])) return false;
        }
        return true;
    }

    // `since` : numéro d'écriture (`overridesWrites`) relevé au départ de la
    // relecture qui apporte `payload` — une écriture partie depuis a pu être
    // enregistrée APRÈS que le serveur a lu les ajustements. `clean` : aucune
    // écriture n'était en vol à ce départ (sinon le serveur a pu lire avant
    // ou après elle : inconnu).
    function receive(payload, forId, { since = null, clean = true } = {}) {
        const { inputs, selectedId } = s();
        if (!inputs || forId !== selectedId) return;
        // Des écritures d'ajustements locales sont en avance sur le serveur :
        // ne pas les écraser par une vue datée — le dernier envoi refera foi.
        // Datée aussi : une relecture partie avant une écriture, même déjà
        // répondue (déplacer un lieu et une étape d'un même geste : la
        // relecture du lieu, traitée avant l'écriture de l'étape, rendait
        // l'ancienne journée et effaçait le geste — parcours-bulk.spec.mjs).
        const stale = since !== null && (since !== overridesWrites || !clean);
        if (Array.isArray(payload?.overrides) && overridesQueued === 0 && !stale) inputs.overrides = payload.overrides;
        if (Array.isArray(payload?.places)) inputs.places = payload.places;
        if (Array.isArray(payload?.photos)) inputs.photos = payload.photos;
        if (Array.isArray(payload?.cameras)) inputs.cameras = payload.cameras;
        if (Array.isArray(payload?.tracks)) inputs.tracks = payload.tracks;
        if (Array.isArray(payload?.planned)) inputs.planned = payload.planned;
        deps.rebuild();
        deps.renderStops();
        deps.applyTimeline();
        adjustmentRevision++;
    }

    // Écritures d'ajustements mises en file : elles partent dans l'ordre des
    // gestes. La fusion locale fait qu'un second clic (descendre deux fois de
    // suite, par exemple) compose sur l'état à jour au lieu de repartir de
    // l'état d'avant le premier — sans elle, les deux envois porteraient le
    // même déplacement et l'un serait perdu.
    let overridesChain = Promise.resolve();
    let overridesQueued = 0;
    // Écritures d'ajustements parties, et répondues (ou échouées), depuis le
    // chargement (jamais remises à zéro) : datent les relectures (`receive`,
    // options `since` et `clean`). `overridesQueued` ne suffit pas : il
    // décroît au DÉPART de chaque écriture, pas à sa réponse.
    let overridesWrites = 0;
    let overridesSettled = 0;
    // Chaque écriture emporte l'entrée d'historique de son geste (même ordre) :
    // un envoi refusé la fait sortir, sinon Ctrl+Z rejouerait un geste jamais
    // enregistré (et l'entrée dépilée revient, comme pour les lieux).
    let pendingHistory = [];
    // Un envoi refusé laisse l'état local (fusionné avant l'envoi) en avance
    // sur le serveur : une relecture /adjustments le resynchronise en fin de
    // file. Son propre échec est absorbé — la laisser rejeter figerait la
    // file rejetée et les gestes suivants ne partiraient jamais ; le drapeau
    // reste alors posé et la tentative se refait au geste suivant.
    let resyncNeeded = false;
    // Écritures en file ou en vol : si la page se ferme avant leur envoi, la
    // sauvegarde de secours (closingWrites) les renvoie par un fetch
    // keepalive. Une écriture en sort à sa réponse — appliquée ou refusée,
    // elle n'est plus « en attente ».
    let pendingWrites = [];

    // Fusion identique au serveur (parcours_store.patch_overrides) : champ
    // présent → remplacé (null l'efface), absent → gardé ; ligne vidée → retirée.
    function mergeOverrides(patches) {
        const { inputs } = s();
        const rows = new Map((inputs.overrides || []).map((o) => [o.key, { ...o }]));
        for (const patch of patches) {
            const row = rows.get(patch.key) || { key: patch.key, ...OVERRIDE_DEFAULTS };
            for (const field of OVERRIDE_FIELDS) {
                // Points de passage : [] les efface, comme le serveur.
                if (field in patch) row[field] = field === 'via' && !patch.via?.length ? null : patch[field];
            }
            if (overrideIsEmpty(row)) rows.delete(patch.key);
            else rows.set(patch.key, row);
        }
        inputs.overrides = [...rows.values()];
    }

    // Historique des ajustements : une entrée = la liste des ajustements telle
    // qu'elle était AVANT le geste (JSON — copie et comparaison en une fois),
    // la position d'un lieu avant son déplacement (`{ place, lat, lon }`), sa
    // création (`{ placeCreate }`, annulée en le supprimant), sa suppression
    // (`{ placeDelete }`, annulée en le recréant — nouvel id : les références
    // sont recollées par remapPlaceId), les valeurs d'avant des champs édités
    // (`{ placeEdit, fields }` — nom, journée, catégorie, rôle, heure, boucle…),
    // ou un ordre accompagné des boucles explicites et des lieux qu'il a
    // changés (`{ overrides, loops: [{ id, loop }]?, placeEdits: [{ id, fields }]? }`,
    // glisser-déposer dans ou hors d'une boucle, déplacement groupé vers une
    // journée). L'annulation rejoue l'état précédent comme des patches, ou
    // applique l'opération inverse du geste lieu.
    const UNDO_LIMIT = 50;
    let undoStack = [];
    let redoStack = [];

    function snapshotOverrides() {
        return JSON.stringify((s().inputs?.overrides || []).map((o) => ({ ...o })));
    }

    // Patches transformant les ajustements actuels en `target` : chaque ligne
    // voulue est posée entière, chaque ligne disparue est vidée (ce qui la
    // retire, même sémantique de fusion que le serveur).
    function patchesTo(target) {
        const fields = { ...OVERRIDE_DEFAULTS };
        // `position` et `via` sont des objets : comparés par valeur.
        const same = (f, a, b) => (f === 'position' || f === 'via'
            ? JSON.stringify(a ?? null) === JSON.stringify(b ?? null) : a === b);
        const current = new Map((s().inputs.overrides || []).map((o) => [o.key, o]));
        const wanted = new Map(target.map((o) => [o.key, o]));
        const patches = [];
        for (const [key, row] of wanted) {
            const next = { key };
            for (const field of Object.keys(fields)) {
                next[field] = field === 'excluded' ? !!row[field] : (row[field] ?? null);
            }
            const cur = current.get(key);
            if (!cur || Object.keys(fields).some((f) => !same(f, next[f], f === 'excluded' ? !!cur[f] : (cur[f] ?? null)))) {
                patches.push(next);
            }
        }
        for (const key of current.keys()) {
            if (!wanted.has(key)) patches.push({ key, ...fields });
        }
        return patches;
    }

    // Bilan visible d'une répartition : ce qui a changé de trajet, sans
    // dérouler chaque point. Plusieurs trajets brisés (inversion d'une
    // journée, déplacement d'un groupe) sont regroupés dans un seul toast.
    function toastLegsRedistribution(reports) {
        const label = (report) => ({
            from: report.fromName || report.from,
            to: report.toName || report.to,
        });
        const moved = reports.filter((report) => !report.dropped);
        const dropped = reports.filter((report) => report.dropped);
        if (moved.length === 1) {
            const report = moved[0];
            const vars = label(report);
            let message;
            if (report.viaCount > 0 && !report.mode && !report.plannedOff) {
                message = report.viaCount === 1
                    ? t('Point de passage du trajet ${from} → ${to} réparti sur les nouveaux trajets.', vars)
                    : t('Points de passage du trajet ${from} → ${to} répartis sur les nouveaux trajets.', vars);
            } else if (report.viaCount === 0 && report.mode && !report.plannedOff) {
                message = t('Mode imposé du trajet ${from} → ${to} reporté sur les nouveaux trajets.', vars);
            } else {
                message = t('Retouches du trajet ${from} → ${to} réparties sur les nouveaux trajets.', vars);
            }
            showToast(message, 'info', t('Parcours'));
        } else if (moved.length > 1) {
            showToast(t('Retouches de ${n} trajets réparties sur les nouveaux trajets.', { n: moved.length }), 'info', t('Parcours'));
        }
        if (dropped.length === 1) {
            showToast(t('Retouches du trajet ${from} → ${to} retirées : il n’existe plus de suite de trajets entre les deux étapes.', label(dropped[0])), 'warning', t('Parcours'));
        } else if (dropped.length > 1) {
            showToast(t('Retouches de ${n} trajets retirées : il n’existe plus de suite de trajets entre leurs étapes.', { n: dropped.length }), 'warning', t('Parcours'));
        }
    }

    // Écrit les patches : fusion locale, reconstruction, envoi en file — sans
    // enregistrer dans l'historique (utilisé par l'annulation elle-même).
    // `historySlot` : { history? } rempli par l'appelant quand il empile une
    // entrée ; en cas de refus, l'entrée sort de sa pile (et `restore` remet
    // l'entrée dépilée par un annuler/rétablir). `gesture` décrit l'état
    // d'avant un geste utilisateur pour répartir les retouches des trajets
    // qu'il brise ; il est absent pendant un annuler/rétablir, qui rejoue un
    // état complet et ne doit pas redécouper les trajets.
    function writeOverrides(patches, historySlot = null, gesture = null) {
        if (!patches.length) return;
        const pid = s().selectedId;
        // Pendant le chargement d'un autre parcours, `inputs` désigne encore
        // le précédent : fusionner ici enverrait les patches du geste au
        // nouveau parcours. Le geste est inerte tant que les entrées ne sont
        // pas celles du parcours ciblé.
        if (s().inputs?.parcours?.id !== pid) return;
        mergeOverrides(patches);
        deps.rebuild();
        let written = patches;
        if (gesture?.beforeOrdered && gesture.beforeOverrides) {
            const split = redistributeBrokenLegs(gesture.beforeOrdered, s().ordered, gesture.beforeOverrides, {
                paths: gesture.paths || new Map(),
                ignoreKeys: gesture.ignoreKeys || new Set(),
            });
            const extra = [
                ...split.removals.map((key) => emptyOverridePatch(key)),
                ...split.patches,
            ];
            if (extra.length) {
                mergeOverrides(extra);
                // Les modes reportés entrent à leur tour dans l'horaire et
                // les chemins : la reconstruction doit les voir tout de suite.
                deps.rebuild();
                written = [...patches, ...extra];
            }
            if (split.reports.length) toastLegsRedistribution(split.reports);
        }
        deps.renderStops();
        deps.applyTimeline();
        pendingHistory.push(historySlot);
        const pending = { pid, patches: written };
        pendingWrites.push(pending);
        overridesQueued++;
        overridesWrites++;
        overridesChain = overridesChain.then(async () => {
            overridesQueued--;
            const slot = pendingHistory.shift();
            try {
                const payload = await deps.fetchJson(`/api/parcours/${pid}/overrides`, {
                    method: 'PATCH',
                    body: JSON.stringify({ overrides: written }),
                    // Survit à la fermeture de la page (les patches sont
                    // minuscules, loin de la limite keepalive de 64 Kio).
                    keepalive: true,
                });
                // Une écriture plus récente attend encore : l'état local la
                // précède déjà, et le serveur renvoie toujours l'ensemble — la
                // réponse du dernier envoi refera foi. Réponse identique à
                // l'état local (geste déjà fusionné) : rien à redessiner, la
                // révision signale seulement la réponse traitée.
                if (overridesQueued === 0) {
                    if (adjustmentsMatchLocal(payload)) adjustmentRevision++;
                    else receive(payload, pid);
                }
            } catch (error) {
                showToast(error.message, 'error');
                const history = slot?.history;
                if (history) {
                    const index = history.stack.lastIndexOf(history.value);
                    if (index >= 0) history.stack.splice(index, 1);
                    if (history.restore) history.restore.stack.push(history.restore.entry);
                    updateButtons();
                }
                resyncNeeded = true;
            } finally {
                pendingWrites = pendingWrites.filter((w) => w !== pending);
                overridesSettled++;
            }
            // File écoulée et état à resynchroniser : la relecture est
            // absorbée (voir `resyncNeeded` ci-dessus).
            if (overridesQueued === 0 && resyncNeeded) {
                try {
                    await reload(pid);
                    resyncNeeded = false;
                } catch (resyncError) {
                    console.warn('[PARCOURS] Relecture des ajustements impossible :', resyncError);
                }
            }
        });
    }

    // Boucles explicites modifiées par un glisser-déposer (entrée/sortie
    // d'une cache) : posées dans les lieux en mémoire AVANT la reconstruction
    // du geste — sinon le nouvel ordre, reconstruit avec l'ancienne boucle,
    // expulserait la cache du bloc le temps de l'aller-retour serveur.
    // `changes` : [{ id, loop }] ; retourne l'état d'avant des lieux
    // effectivement changés (même forme), pour l'historique.
    function applyLoopsLocally(changes) {
        const { inputs } = s();
        if (!inputs || !Array.isArray(changes) || !changes.length) return [];
        const wanted = new Map(changes.map((change) => [change.id, change.loop ?? null]));
        const previous = [];
        inputs.places = (inputs.places || []).map((place) => {
            if (!wanted.has(place.id)) return place;
            const loop = wanted.get(place.id);
            if (JSON.stringify(place.loop ?? null) === JSON.stringify(loop)) return place;
            previous.push({ id: place.id, loop: place.loop ?? null });
            return { ...place, loop };
        });
        return previous;
    }

    // Envoi des boucles posées en mémoire, puis relecture : elle confirme
    // l'état local, ou le corrige si le serveur a refusé.
    async function writePlaceLoops(pid, changes) {
        if (!changes.length) return;
        try {
            for (const { id, loop } of changes) {
                await deps.fetchJson(`/api/parcours/${pid}/places/${id}`, {
                    method: 'PATCH', body: JSON.stringify({ loop }), keepalive: true,
                });
            }
        } catch (error) {
            showToast(error.message, 'error');
        }
        try {
            await reload(pid);
        } catch (error) {
            console.warn('[PARCOURS] Relecture des lieux impossible :', error);
        }
    }

    // `loops` : boucles explicites à réécrire avec le geste (voir
    // applyLoopsLocally) — l'ordre et l'appartenance forment un seul Annuler.
    // `placeEdits` : [{ id, fields }] — valeurs d'avant des lieux déplacés
    // par le même geste (leur date, capturée par l'appelant) : rangs des
    // caches et journées des lieux forment alors un seul Annuler, y compris
    // sans aucun patch (sélection de lieux seule).
    function save(patches, { loops = null, placeEdits = null } = {}) {
        const { selectedId, inputs } = s();
        if (!selectedId || locked() || !inputs) return;
        const before = snapshotOverrides();
        const historySlot = {};
        // État figé avant la fusion : c'est lui qui dit quels trajets
        // retouchés étaient consécutifs, et où passait leur chemin. Les clés
        // de trajet explicitement patchées par le geste (effacement,
        // réinitialisation) ne sont jamais ressuscitées par la répartition.
        const gesture = {
            beforeOrdered: s().ordered,
            beforeOverrides: JSON.parse(before),
            paths: new Map(typeof deps.legPaths === 'function' ? deps.legPaths() : []),
            ignoreKeys: new Set(patches.map((patch) => patch.key).filter((key) => typeof key === 'string' && key.startsWith(LEG_KEY_PREFIX))),
        };
        // Même garde que writeOverrides : entrées d'un autre parcours encore
        // en mémoire, rien n'est touché.
        const loopsBefore = inputs.parcours?.id === selectedId ? applyLoopsLocally(loops) : [];
        writeOverrides(patches, historySlot, gesture);
        if (!patches.length && loopsBefore.length) {
            deps.rebuild();
            deps.renderStops();
            deps.applyTimeline();
        }
        // Le geste n'entre dans l'historique que s'il a changé quelque chose ;
        // l'entrée suit l'écriture : un refus du serveur la fait sortir. La
        // répartition est fusionnée avant cette comparaison : réordonnancement
        // et déplacement des retouches forment donc un seul Annuler. Boucles
        // ou lieux déplacés : l'entrée devient un objet composite — même sans
        // aucun patch (sélection de lieux seule), elle entre quand même.
        const edits = (Array.isArray(placeEdits) ? placeEdits : []).filter(
            (edit) => edit?.id != null && Object.keys(edit.fields || {}).length,
        );
        if (snapshotOverrides() !== before || loopsBefore.length || edits.length) {
            const entry = loopsBefore.length || edits.length
                ? {
                    overrides: before,
                    ...(loopsBefore.length ? { loops: loopsBefore } : {}),
                    ...(edits.length ? { placeEdits: edits } : {}),
                }
                : before;
            push(entry);
            historySlot.history = { stack: undoStack, value: entry };
        }
        if (loopsBefore.length) {
            const applied = new Set(loopsBefore.map((change) => change.id));
            writePlaceLoops(selectedId, loops.filter((change) => applied.has(change.id)));
        }
    }

    function push(entry) {
        undoStack.push(entry);
        if (undoStack.length > UNDO_LIMIT) undoStack.shift();
        redoStack = [];
        updateButtons();
    }

    function placeById(id) {
        return (s().inputs?.places || []).find((p) => p.id === id) || null;
    }

    // Le lieu recréé par une annulation de suppression a un nouvel id : ce qui
    // citait l'ancien est recollé dessus — entrées d'historique (déplacements,
    // créations en attente) et références serveur (ajustements, photos) restées
    // orphelines sous la clé « place:oldId ».
    function remapPlaceId(oldId, newId) {
        // SQLite peut réattribuer le même id à la recréation : les références
        // « place:oldId » redeviennent valides d'elles-mêmes, rien à recoller.
        if (oldId === newId) return;
        const oldKey = `place:${oldId}`;
        const newKey = `place:${newId}`;
        const remap = (key) => remapPlaceKey(key, oldKey, newKey);
        for (const stack of [undoStack, redoStack]) {
            stack.forEach((entry, index) => {
                const remapRows = (json) => {
                    const rows = JSON.parse(json);
                    return rows.some((o) => remap(o.key) !== o.key)
                        ? JSON.stringify(rows.map((o) => ({ ...o, key: remap(o.key) }))) : json;
                };
                // Les boucles citent leurs étapes par clé « place:<id>… » :
                // recollées comme les ajustements.
                const remapLoopKeys = (loop) => (Array.isArray(loop?.keys)
                    ? { ...loop, keys: loop.keys.map(remap) } : loop);
                if (typeof entry === 'string') {
                    stack[index] = remapRows(entry);
                } else if (typeof entry.overrides === 'string') {
                    entry.overrides = remapRows(entry.overrides);
                    for (const change of entry.loops || []) {
                        if (change.id === oldId) change.id = newId;
                        change.loop = remapLoopKeys(change.loop);
                    }
                    for (const edit of entry.placeEdits || []) {
                        if (edit.id === oldId) edit.id = newId;
                        if (edit.fields?.loop) edit.fields = { ...edit.fields, loop: remapLoopKeys(edit.fields.loop) };
                    }
                } else {
                    if (entry.place === oldId) entry.place = newId;
                    if (entry.placeCreate === oldId) entry.placeCreate = newId;
                    if (entry.placeDelete?.id === oldId) entry.placeDelete.id = newId;
                    if (entry.placeEdit === oldId) entry.placeEdit = newId;
                    if (entry.fields?.loop) entry.fields = { ...entry.fields, loop: remapLoopKeys(entry.fields.loop) };
                }
            });
        }
        const moved = (s().inputs?.overrides || []).filter((o) => remap(o.key) !== o.key);
        const patches = moved.map((o) => {
            const patch = { key: remap(o.key) };
            for (const field of OVERRIDE_FIELDS) {
                patch[field] = field === 'excluded' ? !!o[field] : (o[field] ?? null);
            }
            return patch;
        });
        if (patches.length) {
            for (const o of moved) patches.push(emptyOverridePatch(o.key));
            writeOverrides(patches);
        }
        for (const photo of s().inputs?.photos || []) {
            if (photo.stopKey === oldKey) deps.linkPhoto(photo.id, newKey);
        }
    }

    // Dépile `from` vers `to` : l'état actuel passe dans `to`, l'entrée dépilée
    // est rejouée. Une entrée d'un lieu disparu est sautée.
    function stepHistory(from, to) {
        const { selectedId, inputs } = s();
        if (!selectedId || locked() || !inputs) return;
        while (from.length) {
            const entry = from.pop();
            if (typeof entry === 'string') {
                const back = snapshotOverrides();
                to.push(back);
                writeOverrides(patchesTo(JSON.parse(entry)), { history: {
                    stack: to, value: back, restore: { stack: from, entry } } });
                break;
            }
            if (typeof entry.overrides === 'string') {
                // Ordre + boucles (glisser une cache dans ou hors d'une
                // boucle explicite) + journées des lieux d'un même geste :
                // tout revient ensemble. Lieux disparus : leurs boucles et
                // éditions sont sautées, comme à l'enregistrement.
                const loops = (entry.loops || []).filter((change) => placeById(change.id));
                const placeEdits = (entry.placeEdits || []).filter((edit) => placeById(edit.id));
                const before = snapshotOverrides();
                // Valeurs actuelles des mêmes clés : l'entrée inverse, pour
                // le rétablissement — capturées AVANT la pose locale des
                // boucles, qui récrit déjà les lieux en mémoire.
                const placeEditsBefore = placeEdits.map((edit) => ({
                    id: edit.id, fields: capturePlaceFields(placeById(edit.id), edit.fields),
                }));
                const loopsBefore = applyLoopsLocally(loops);
                const back = { overrides: before, loops: loopsBefore };
                if (placeEditsBefore.length) back.placeEdits = placeEditsBefore;
                to.push(back);
                const patches = patchesTo(JSON.parse(entry.overrides));
                writeOverrides(patches, { history: {
                    stack: to, value: back, restore: { stack: from, entry } } });
                if (!patches.length) {
                    deps.rebuild();
                    deps.renderStops();
                    deps.applyTimeline();
                }
                const applied = new Set(loopsBefore.map((change) => change.id));
                writePlaceLoops(selectedId, loops.filter((change) => applied.has(change.id)));
                for (const edit of placeEdits) updatePlace(edit.id, edit.fields, { record: false });
                break;
            }
            if (entry.placeCreate) {
                // Annuler une création : supprimer le lieu, qui repartira au
                // rétablissement avec les données capturées ici.
                const place = placeById(entry.placeCreate);
                if (!place) continue;
                const back = { placeDelete: { ...place } };
                to.push(back);
                deletePlace(place.id, { record: false }).then((ok) => {
                    if (ok) return;
                    const index = to.lastIndexOf(back);
                    if (index >= 0) to.splice(index, 1);
                    from.push(entry);
                    updateButtons();
                    deps.renderLayer();
                });
                break;
            }
            if (entry.placeDelete) {
                // Annuler une suppression : recréer le lieu. Le serveur donne
                // un nouvel id — ce qui citait l'ancien est recollé dessus.
                const data = { ...entry.placeDelete };
                const oldId = data.id;
                delete data.id;
                createPlace(data, { record: false }).then((place) => {
                    if (!place?.id) {
                        from.push(entry);
                        updateButtons();
                        return;
                    }
                    to.push({ placeCreate: place.id });
                    remapPlaceId(oldId, place.id);
                    updateButtons();
                });
                break;
            }
            if (entry.placeEdit != null) {
                // Édition d'un lieu (champs patchés) : échange symétrique —
                // les valeurs actuelles des mêmes clés partent dans `to`,
                // celles de l'entrée sont réappliquées.
                const edited = placeById(entry.placeEdit);
                if (!edited) continue;
                const back = { placeEdit: edited.id, fields: capturePlaceFields(edited, entry.fields) };
                to.push(back);
                updatePlace(edited.id, entry.fields, { record: false }).then((ok) => {
                    if (ok) return;
                    // Refusé : l'entrée retourne d'où elle venait.
                    const index = to.lastIndexOf(back);
                    if (index >= 0) to.splice(index, 1);
                    from.push(entry);
                    updateButtons();
                    deps.renderLayer();
                });
                break;
            }
            const place = placeById(entry.place);
            if (!place) continue;
            const back = { place: place.id, lat: place.lat, lon: place.lon };
            to.push(back);
            updatePlace(place.id, { lat: entry.lat, lon: entry.lon }, { record: false }).then((ok) => {
                if (ok) return;
                // Refusé : l'entrée retourne d'où elle venait.
                const index = to.lastIndexOf(back);
                if (index >= 0) to.splice(index, 1);
                from.push(entry);
                updateButtons();
                deps.renderLayer();
            });
            break;
        }
        updateButtons();
    }

    function updateButtons() {
        const undo = el('btnParcoursUndo');
        const redo = el('btnParcoursRedo');
        if (undo) undo.disabled = undoStack.length === 0;
        if (redo) redo.disabled = redoStack.length === 0;
    }

    // Nouvel ordre d'une journée : un rang pour chacune de ses étapes.
    // `options.loops` : boucles explicites changées par le même geste (save).
    function reorderDay(keys, options = {}) {
        save(keys.map((key, rank) => ({ key, rank })), options);
    }

    function moveStop(day, key, delta) {
        const keys = day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => stop.key);
        const from = keys.indexOf(key);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= keys.length) return;
        keys.splice(to, 0, keys.splice(from, 1)[0]);
        reorderDay(keys);
    }

    // Déplacer une étape vers une autre journée, au rang où elle est lâchée :
    // sa clé rejoint les rangs de la journée cible ; revenue à sa journée
    // d'origine, l'ajustement « journée » disparaît (comme le panneau). Un
    // lieu ou une géocache ajoutée à la main change de journée par son lieu
    // (la reconstruction ignore l'ajustement « journée » de leur clé).
    function moveStopToDay(day, key, index, options = {}) {
        const sourceDay = s().ordered?.days.find((d) => d.stops.some((stop) => stop.key === key));
        const source = sourceDay?.stops.find((stop) => stop.key === key);
        const original = source?.movedFrom || sourceDay?.date;
        const keys = day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => stop.key);
        keys.splice(Math.min(index, keys.length), 0, key);
        if (isPlaceBacked(source)) {
            // La journée du lieu change avec les rangs des étapes : un seul
            // Annuler — la date d'avant part dans l'entrée composite, et la
            // mise à jour n'enregistre pas une entrée propre.
            const place = placeById(source.placeId);
            const placeEdits = place && (place.date ?? null) !== day.date
                ? [{ id: place.id, fields: { date: place.date ?? null } }]
                : null;
            updatePlace(source.placeId, { date: day.date }, { record: false });
            save(keys.map((k, rank) => ({ key: k, rank })), { ...options, placeEdits });
            return;
        }
        save(keys.map((k, rank) => (k === key
            ? { key: k, day: day.date === original ? null : day.date, rank }
            : { key: k, rank })), options);
    }

    function resetDayOrder(day) {
        save(day.stops.filter((stop) => !isDerivedStop(stop)).map((stop) => ({ key: stop.key, rank: null })));
    }

    // Écritures encore en file ou en vol quand la page se ferme : renvoyées
    // par un fetch keepalive, qui survit au déchargement (parcours_data.js
    // les écoute sur `pagehide`). Concaténées par parcours dans l'ordre des
    // gestes — le serveur les applique pareil, et une écriture déjà reçue
    // est appliquée une seconde fois sans effet.
    function closingWrites() {
        const byPid = new Map();
        for (const write of pendingWrites) {
            const list = byPid.get(write.pid) || [];
            byPid.set(write.pid, list.concat(write.patches));
        }
        return [...byPid.entries()].map(([pid, patches]) => ({
            url: `/api/parcours/${pid}/overrides`,
            body: JSON.stringify({ overrides: patches }),
        }));
    }

    function resetAll() {
        // Même file que les PATCH : un déplacement encore en vol doit être
        // écrit AVANT la remise à zéro, sinon il ressusciterait ses ajustements.
        // Le vidage par lignes nulles retire chaque ajustement — et entre dans
        // l'historique comme les autres gestes.
        save(patchesTo([]));
    }

    // Relecture légère après un geste : /adjustments renvoie les ajustements,
    // lieux, photos et caméras — pas les journées reconstruites ni, sauf
    // `tracks` (envoi ou retrait d'une trace), les points GPS des traces.
    async function reload(forId, { tracks = false } = {}) {
        // Le parcours a changé pendant la requête : rien à appliquer.
        if (forId !== s().selectedId) return;
        const since = overridesWrites;
        const clean = overridesSettled === overridesWrites;
        const fresh = await deps.fetchJson(`/api/parcours/${forId}/adjustments${tracks ? '?tracks=1' : ''}`);
        receive(fresh, forId, { since, clean });
    }

    async function createPlace(data, { record = true } = {}) {
        const pid = s().selectedId;
        if (!pid || locked()) return false;
        try {
            const { place } = await deps.fetchJson(`/api/parcours/${pid}/places`, { method: 'POST', body: JSON.stringify(data), keepalive: true });
            await reload(pid);
            if (record && place?.id != null) push({ placeCreate: place.id });
            return place || false;
        } catch (error) {
            showToast(error.message, 'error');
            return false;
        }
    }

    // Valeurs d'avant des clés de `fields` sur `place`, pour l'entrée
    // inverse d'un annuler/rétablir (null quand la clé est absente).
    function capturePlaceFields(place, fields) {
        const captured = {};
        for (const key of Object.keys(fields || {})) captured[key] = place[key] ?? null;
        return captured;
    }

    // Édition d'un lieu (nom, journée, catégorie, rôle, heure, coordonnées
    // saisies, boucle par les panneaux…) : enregistrée dans l'historique
    // comme `{ placeEdit: id, fields }` — les valeurs d'avant des seules
    // clés qui changent. `record: false` pour les gestes qui portent déjà
    // leur entrée (déplacement sur la carte, annuler/rétablir, déplacements
    // groupés en entrée composite).
    async function updatePlace(id, data, { record = true } = {}) {
        const pid = s().selectedId;
        if (!pid || locked()) return false;
        const place = placeById(id);
        const before = {};
        if (place) {
            for (const key of Object.keys(data || {})) {
                const current = place[key] ?? null;
                const next = data[key] ?? null;
                // Objets (loop…) comparés par valeur, scalaires directement.
                const same = (current !== null && typeof current === 'object')
                    || (next !== null && typeof next === 'object')
                    ? JSON.stringify(current) === JSON.stringify(next) : current === next;
                if (!same) before[key] = current;
            }
        }
        try {
            await deps.fetchJson(`/api/parcours/${pid}/places/${id}`, { method: 'PATCH', body: JSON.stringify(data), keepalive: true });
            await reload(pid);
            if (record && Object.keys(before).length) push({ placeEdit: id, fields: before });
            return true;
        } catch (error) {
            showToast(error.message, 'error');
            return false;
        }
    }

    async function deletePlace(id, { record = true } = {}) {
        const pid = s().selectedId;
        if (!pid || locked()) return false;
        // Données capturées avant la requête : une suppression annulée recrée
        // le lieu tel qu'il était.
        const place = placeById(id);
        try {
            await deps.fetchJson(`/api/parcours/${pid}/places/${id}`, { method: 'DELETE', keepalive: true });
            // Les déplacements, éditions et créations citant le lieu
            // deviennent morts ; les entrées « suppression », elles, restent
            // rejouables. Les entrées composites restent aussi : leurs
            // boucles et éditions du lieu sont filtrées à l'application.
            const kept = (entry) => typeof entry === 'string'
                || (entry.place !== id && entry.placeCreate !== id && entry.placeEdit !== id);
            undoStack = undoStack.filter(kept);
            redoStack = redoStack.filter(kept);
            if (record && place) push({ placeDelete: { ...place } });
            else updateButtons();
            await reload(pid);
            return true;
        } catch (error) {
            showToast(error.message, 'error');
            return false;
        }
    }

    return {
        locked,
        receive,
        save,
        reload,
        createPlace,
        updatePlace,
        deletePlace,
        placeById,
        push,
        reorderDay,
        moveStop,
        moveStopToDay,
        resetDayOrder,
        resetAll,
        updateButtons,
        undo: () => stepHistory(undoStack, redoStack),
        redo: () => stepHistory(redoStack, undoStack),
        resetHistory: () => { undoStack = []; redoStack = []; },
        depths: () => ({ undo: undoStack.length, redo: redoStack.length }),
        queued: () => overridesQueued,
        closingWrites,
        revision: () => adjustmentRevision,
    };
}
