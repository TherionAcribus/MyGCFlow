// File d'écritures des ajustements (static/js/parcours_adjust.mjs) : fusion
// locale, envois séquentiels, resynchronisation après un envoi refusé — dont
// le cas où la relecture échoue elle-même (la file ne doit pas se figer).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createParcoursAdjust, remapPlaceKey } from '../../static/js/parcours_adjust.mjs';

// updateButtons touche le DOM (boutons Annuler/Rétablir de la page) : absents.
globalThis.document = { getElementById: () => null };

// Mini-serveur : même fusion que parcours_store.patch_overrides (champ
// présent remplacé, ligne vidée retirée), journal des requêtes et échecs
// scriptés (`failures` consommée une fois).
const OVERRIDE_FIELDS = ['rank', 'pinnedTime', 'day', 'excluded', 'legMode', 'visitMin', 'position', 'infoCard', 'via', 'plannedOff'];
const EMPTY_ROW = { rank: null, pinnedTime: null, day: null, excluded: false, legMode: null, visitMin: null, position: null, infoCard: null, via: null, plannedOff: null };

function mergeInto(serverRows, patches) {
    const rows = new Map(serverRows.map((o) => [o.key, { ...o }]));
    for (const patch of patches) {
        const row = rows.get(patch.key) || { key: patch.key, ...EMPTY_ROW };
        for (const field of OVERRIDE_FIELDS) {
            if (field in patch) row[field] = field === 'via' && !patch.via?.length ? null : patch[field];
        }
        const empty = OVERRIDE_FIELDS.every((f) => (row[f] ?? null) === null || row[f] === false);
        if (empty) rows.delete(patch.key);
        else rows.set(patch.key, row);
    }
    return [...rows.values()];
}

function harness({ rebuild = () => {} } = {}) {
    const calls = [];
    const failures = new Set();
    const holds = new Map();   // 'METHOD url' → promesse à attendre avant de répondre (consommée une fois)
    const server = { overrides: [], places: [], nextPlaceId: 1 };
    const toasts = [];
    // `inputs.parcours.id` reflète la charge réelle de /inputs : les gestes
    // sont inertes tant que les entrées ne sont pas celles du parcours ouvert.
    const state = { selectedId: 7, inputs: { parcours: { id: 7 }, overrides: [], places: [], photos: [], cameras: [], tracks: [] } };
    const placeMatch = (url) => url.match(/^\/api\/parcours\/7\/places(?:\/(\d+))?$/);
    const adjust = createParcoursAdjust({
        getState: () => state,
        fetchJson: async (url, options = {}) => {
            const method = options.method || 'GET';
            calls.push(`${method} ${url}`);
            const gate = holds.get(`${method} ${url}`);
            if (gate) { holds.delete(`${method} ${url}`); await gate; }
            if (failures.delete(`${method} ${url}`)) throw new Error('HTTP 503');
            if (method === 'PATCH' && url.endsWith('/overrides')) {
                server.overrides = mergeInto(server.overrides, JSON.parse(options.body).overrides);
                return { overrides: server.overrides.map((o) => ({ ...o })) };
            }
            // Lieux : même sémantique que le serveur — champ présent remplacé,
            // création sous un nouvel id (jamais réattribué).
            const places = placeMatch(url);
            if (places && method === 'POST' && !places[1]) {
                const place = { id: server.nextPlaceId++, ...JSON.parse(options.body) };
                server.places.push(place);
                return { place: { ...place } };
            }
            if (places && method === 'PATCH' && places[1]) {
                const place = server.places.find((p) => p.id === Number(places[1]));
                if (!place) throw new Error('HTTP 404');
                Object.assign(place, JSON.parse(options.body));
                return { place: { ...place } };
            }
            if (places && method === 'DELETE' && places[1]) {
                server.places = server.places.filter((p) => p.id !== Number(places[1]));
                return { ok: true };
            }
            if (method === 'GET' && url.endsWith('/adjustments')) {
                return {
                    overrides: server.overrides.map((o) => ({ ...o })),
                    places: server.places.map((p) => ({ ...p })),
                    photos: [], cameras: [], tracks: [],
                };
            }
            throw new Error(`unexpected ${method} ${url}`);
        },
        rebuild,
        renderStops: () => {},
        applyTimeline: () => {},
        renderLayer: () => {},
        linkPhoto: () => {},
        clockRunning: () => false,
        showToast: (message, type) => toasts.push({ message, type }),
        t: (x, vars = {}) => x.replace(/\$\{(\w+)\}/g, (_, name) => vars[name] ?? ''),
    });
    return { adjust, calls, failures, holds, server, state, toasts };
}

// Les envois passent par une file de promesses : quelques macrotâches la
// vident quand les fetch répondent tout de suite.
const drain = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const patchCalls = (calls) => calls.filter((c) => c.startsWith('PATCH'));
const reloadCalls = (calls) => calls.filter((c) => c.includes('/adjustments'));

test('deux gestes en file partent dans l’ordre et composent', async () => {
    const { adjust, calls, server, state } = harness();
    adjust.save([{ key: 'gc:1', rank: 0 }]);
    adjust.save([{ key: 'gc:1', rank: 3 }]);
    await drain();
    assert.equal(patchCalls(calls).length, 2);
    assert.deepEqual(server.overrides.map((o) => [o.key, o.rank]), [['gc:1', 3]]);
    assert.deepEqual(state.inputs.overrides.map((o) => o.key), ['gc:1']);
    assert.equal(reloadCalls(calls).length, 0);
    assert.equal(adjust.queued(), 0);
});

test('un geste est inerte tant que les entrées sont celles d’un autre parcours', async () => {
    // Fenêtre de chargement d'un parcours : `inputs` désigne encore le
    // précédent — rien ne fusionne ni ne part vers le parcours ouvert.
    const { adjust, calls, state } = harness();
    state.inputs = { parcours: { id: 8 }, overrides: [], places: [], photos: [], cameras: [], tracks: [] };
    adjust.save([{ key: 'gc:1', rank: 0 }]);
    await drain();
    assert.equal(patchCalls(calls).length, 0);
    assert.deepEqual(state.inputs.overrides, []);
});

test('infoCard est fusionné localement et rejoué par annuler/rétablir', async () => {
    const { adjust, server, state } = harness();
    adjust.save([{ key: 'gc:1', infoCard: 'hide' }]);
    assert.equal(state.inputs.overrides.find((o) => o.key === 'gc:1')?.infoCard, 'hide');
    await drain();
    assert.equal(server.overrides.find((o) => o.key === 'gc:1')?.infoCard, 'hide');

    adjust.save([{ key: 'gc:1', infoCard: null }]);
    assert.equal(state.inputs.overrides.length, 0);
    await drain();
    assert.equal(server.overrides.length, 0);

    adjust.undo();
    assert.equal(state.inputs.overrides.find((o) => o.key === 'gc:1')?.infoCard, 'hide');
    adjust.redo();
    assert.equal(state.inputs.overrides.length, 0);
    await drain();
    assert.equal(server.overrides.length, 0);
});

test('envoi refusé : l’état local est resynchronisé par /adjustments', async () => {
    const { adjust, calls, failures, server, state, toasts } = harness();
    failures.add('PATCH /api/parcours/7/overrides');
    adjust.save([{ key: 'gc:1', rank: 0 }]);
    await drain();
    assert.equal(patchCalls(calls).length, 1);
    assert.equal(reloadCalls(calls).length, 1);
    assert.equal(server.overrides.length, 0);
    assert.deepEqual(state.inputs.overrides, []);
    assert.deepEqual(toasts.map((toast) => toast.type), ['error']);
    assert.equal(adjust.depths().undo, 0);
    assert.equal(adjust.queued(), 0);
});

test('relecture impossible après un refus : les gestes suivants partent quand même', async () => {
    const { adjust, calls, failures, server, state } = harness();
    failures.add('PATCH /api/parcours/7/overrides');
    failures.add('GET /api/parcours/7/adjustments');
    adjust.save([{ key: 'gc:1', rank: 0 }]);
    await drain();
    assert.equal(patchCalls(calls).length, 1);
    assert.equal(reloadCalls(calls).length, 1);
    // Relecture ratée : le geste refusé reste affiché.
    assert.deepEqual(state.inputs.overrides.map((o) => o.key), ['gc:1']);

    // Réseau revenu : la file, jadis figée rejetée, doit repartir et la
    // resynchronisation est retentée.
    adjust.save([{ key: 'gc:2', rank: 0 }]);
    await drain();
    assert.equal(patchCalls(calls).length, 2);
    assert.equal(reloadCalls(calls).length, 2);
    assert.deepEqual(server.overrides.map((o) => o.key), ['gc:2']);
    assert.deepEqual(state.inputs.overrides.map((o) => o.key), ['gc:2']);
});

// La page se ferme avec des écritures en file ou en vol : la sauvegarde de
// secours (fetch keepalive sur `pagehide`) les renvoie toutes, concaténées
// dans l'ordre des gestes — une écriture déjà reçue s'applique sans effet.
test('fermeture avec des écritures en file : closingWrites les renvoie toutes', async () => {
    const { adjust, holds, server } = harness();
    let release;
    holds.set('PATCH /api/parcours/7/overrides', new Promise((r) => { release = r; }));
    adjust.save([{ key: 'gc:1', rank: 0 }]);
    // Le premier envoi part et reste en vol ; le second reste en file.
    await new Promise((r) => setImmediate(r));
    adjust.save([{ key: 'gc:2', rank: 0 }]);
    const closing = adjust.closingWrites();
    assert.equal(closing.length, 1);
    assert.equal(closing[0].url, '/api/parcours/7/overrides');
    assert.deepEqual(JSON.parse(closing[0].body).overrides, [
        { key: 'gc:1', rank: 0 }, { key: 'gc:2', rank: 0 }]);
    release();
    await drain();
    assert.equal(adjust.closingWrites().length, 0);
    assert.deepEqual(server.overrides.map((o) => o.key).sort(), ['gc:1', 'gc:2']);
});

test('recollage d’un lieu recréé : clé du lieu, passages de base, bouts d’un trajet', () => {
    const remap = (key) => remapPlaceKey(key, 'place:5', 'place:9');
    assert.equal(remap('place:5'), 'place:9');
    assert.equal(remap('place:5:2025-07-12:start'), 'place:9:2025-07-12:start');
    assert.equal(remap('leg:place:5:2025-07-12:start>GC1'), 'leg:place:9:2025-07-12:start>GC1');
    assert.equal(remap('leg:GC1>place:5'), 'leg:GC1>place:9');
    // Un autre lieu (préfixe commun) et les autres clés restent tels quels.
    for (const key of ['place:55', 'leg:place:55>GC1', 'GC5', 'lab:abc', 'dnf:5']) assert.equal(remap(key), key);
});

test('réordonnancement : les retouches du trajet brisé sont réparties dans le même annuler', async () => {
    const coords = { A: [0, 0], X: [4, 0], B: [10, 0] };
    const baseOrder = ['A', 'B', 'X'];
    let stateRef = null;
    const rebuild = () => {
        const rows = new Map((stateRef.inputs.overrides || []).map((o) => [o.key, o]));
        const rankOf = (key) => rows.get(key)?.rank;
        const keys = [...baseOrder].sort((a, b) => {
            const ra = rankOf(a);
            const rb = rankOf(b);
            if (Number.isFinite(ra) && Number.isFinite(rb)) return ra - rb;
            if (Number.isFinite(ra)) return -1;
            if (Number.isFinite(rb)) return 1;
            return baseOrder.indexOf(a) - baseOrder.indexOf(b);
        });
        stateRef.ordered = {
            days: [{
                date: '2025-07-12',
                stops: keys.map((key) => ({ key, lon: coords[key][0], lat: coords[key][1], name: key })),
            }],
        };
    };
    const { adjust, server, state, toasts } = harness({ rebuild });
    stateRef = state;
    const original = { key: 'leg:A>B', via: [[2, 0], [6, 0]], legMode: 'walk' };
    state.inputs.overrides = [{ ...original, via: original.via.map((p) => [...p]) }];
    server.overrides = [{ ...original, via: original.via.map((p) => [...p]) }];
    rebuild();

    // Nouvel ordre A, X, B : X s'insère dans le trajet retouché A>B.
    adjust.save([{ key: 'A', rank: 0 }, { key: 'X', rank: 1 }, { key: 'B', rank: 2 }]);
    const local = new Map(state.inputs.overrides.map((o) => [o.key, o]));
    assert.equal(local.has('leg:A>B'), false);
    assert.deepEqual(local.get('leg:A>X')?.via, [[2, 0]]);
    assert.deepEqual(local.get('leg:X>B')?.via, [[6, 0]]);
    assert.equal(local.get('leg:A>X')?.legMode, 'walk');
    assert.equal(local.get('leg:X>B')?.legMode, 'walk');
    assert.deepEqual(toasts.map((toast) => toast.type), ['info']);
    assert.match(toasts[0].message, /Retouches du trajet A → B réparties/);

    // Une seule écriture porte le réordonnancement, le retrait de l'ancienne
    // clé et les nouvelles lignes : le serveur aboutit au même état.
    await drain();
    const stored = new Map(server.overrides.map((o) => [o.key, o]));
    assert.equal(stored.has('leg:A>B'), false);
    assert.deepEqual(stored.get('leg:A>X')?.via, [[2, 0]]);
    assert.deepEqual(stored.get('leg:X>B')?.via, [[6, 0]]);

    // Ctrl+Z restaure les rangs et le trajet retouché d'origine en un pas,
    // sans redécouper ni émettre un second toast de répartition.
    adjust.undo();
    const undone = new Map(state.inputs.overrides.map((o) => [o.key, o]));
    assert.deepEqual(undone.get('leg:A>B')?.via, [[2, 0], [6, 0]]);
    assert.equal(undone.get('leg:A>B')?.legMode, 'walk');
    assert.equal(undone.has('leg:A>X'), false);
    assert.equal(undone.has('leg:X>B'), false);
    assert.equal(state.ordered.days[0].stops.map((stop) => stop.key).join(','), 'A,B,X');
    assert.equal(toasts.length, 1);
    await drain();
    const storedUndo = new Map(server.overrides.map((o) => [o.key, o]));
    assert.deepEqual(storedUndo.get('leg:A>B')?.via, [[2, 0], [6, 0]]);
    assert.equal(storedUndo.has('leg:A>X'), false);
});

// Lieu posé dans le serveur et dans l'état local (la relecture les
// synchronise, mais la capture des valeurs d'avant lit l'état local).
function seedPlace(state, server, place) {
    const row = { kind: 'place', name: null, lat: 45.9, lon: 6.1, date: null, time: null, ...place };
    server.places.push({ ...row });
    state.inputs.places.push({ ...row });
    server.nextPlaceId = Math.max(server.nextPlaceId, row.id + 1);
    return row;
}

test('édition d’un lieu : enregistrée dans l’historique, défaite puis rétablie', async () => {
    const { adjust, server, state } = harness();
    seedPlace(state, server, { id: 3, name: 'Belvédère', date: '2025-07-12' });

    assert.equal(await adjust.updatePlace(3, { name: 'Mont Baron' }), true);
    await drain();
    assert.equal(server.places[0].name, 'Mont Baron');
    assert.equal(adjust.depths().undo, 1);

    adjust.undo();
    await drain();
    assert.equal(server.places[0].name, 'Belvédère');
    assert.equal(state.inputs.places[0].name, 'Belvédère');
    assert.equal(adjust.depths().undo, 0);
    assert.equal(adjust.depths().redo, 1);

    adjust.redo();
    await drain();
    assert.equal(server.places[0].name, 'Mont Baron');
    assert.equal(adjust.depths().undo, 1);
    assert.equal(adjust.depths().redo, 0);
});

test('édition sans changement ou avec record:false : aucune entrée d’historique', async () => {
    const { adjust, server, state } = harness();
    seedPlace(state, server, { id: 5, name: 'Belvédère' });

    // Même valeur, et null pour une clé absente : rien n'a changé.
    assert.equal(await adjust.updatePlace(5, { name: 'Belvédère' }), true);
    assert.equal(await adjust.updatePlace(5, { time: null }), true);
    await drain();
    assert.equal(adjust.depths().undo, 0);

    // record:false (geste porté par une entrée composite ou manuelle) :
    // l'écriture a bien lieu, mais rien ne s'empile.
    assert.equal(await adjust.updatePlace(5, { name: 'Autre' }, { record: false }), true);
    await drain();
    assert.equal(server.places[0].name, 'Autre');
    assert.equal(adjust.depths().undo, 0);
});

test('geste composite rangs + journée d’un lieu : un seul annuler restaure les deux', async () => {
    const { adjust, server, state } = harness();
    seedPlace(state, server, { id: 4, date: '2025-07-13' });

    // Comme moveStopToDay : la date d'avant est capturée par l'appelant,
    // l'écriture du lieu n'enregistre pas d'entrée propre.
    const placeEdits = [{ id: 4, fields: { date: '2025-07-13' } }];
    await adjust.updatePlace(4, { date: '2025-07-12' }, { record: false });
    adjust.save([{ key: 'gc:1', rank: 0 }, { key: 'gc:2', rank: 1 }], { placeEdits });
    await drain();
    assert.equal(server.places.find((p) => p.id === 4).date, '2025-07-12');
    assert.equal(server.overrides.length, 2);
    // Un seul Annuler pour tout le geste — pas d'entrée double du lieu.
    assert.equal(adjust.depths().undo, 1);

    adjust.undo();
    await drain();
    assert.equal(server.places.find((p) => p.id === 4).date, '2025-07-13');
    assert.equal(state.inputs.places.find((p) => p.id === 4).date, '2025-07-13');
    assert.equal(server.overrides.length, 0);
    assert.equal(adjust.depths().undo, 0);
    assert.equal(adjust.depths().redo, 1);

    adjust.redo();
    await drain();
    assert.equal(server.places.find((p) => p.id === 4).date, '2025-07-12');
    assert.equal(server.overrides.length, 2);
});

test('sélection de lieux seule : l’entrée composite entre sans aucun patch de rangs', async () => {
    const { adjust, server, state } = harness();
    seedPlace(state, server, { id: 8, date: '2025-07-13' });

    await adjust.updatePlace(8, { date: '2025-07-12' }, { record: false });
    adjust.save([], { placeEdits: [{ id: 8, fields: { date: '2025-07-13' } }] });
    await drain();
    assert.equal(server.overrides.length, 0);
    assert.equal(adjust.depths().undo, 1);

    adjust.undo();
    await drain();
    assert.equal(server.places.find((p) => p.id === 8).date, '2025-07-13');
});

test('lieu recréé par annulation d’une suppression : les placeEdits composites sont recollés', async () => {
    const { adjust, server, state } = harness();
    seedPlace(state, server, { id: 6, date: '2025-07-13', name: 'Lieu' });

    // Geste composite citant le lieu 6 (déplacé au 12), puis suppression :
    // les entrées composites survivent au filtre de la suppression.
    await adjust.updatePlace(6, { date: '2025-07-12' }, { record: false });
    adjust.save([{ key: 'gc:1', rank: 0 }], { placeEdits: [{ id: 6, fields: { date: '2025-07-13' } }] });
    await drain();
    assert.equal(await adjust.deletePlace(6), true);
    await drain();
    assert.equal(server.places.length, 0);
    assert.equal(adjust.depths().undo, 2);

    // Annuler la suppression recrée le lieu sous un nouvel id — avec la
    // date du 12, celle qu'il portait à la suppression.
    adjust.undo();
    await drain();
    assert.equal(server.places.length, 1);
    const newId = server.places[0].id;
    assert.notEqual(newId, 6);
    assert.equal(server.places[0].date, '2025-07-12');

    // Annuler le geste composite : sans recollage, l'édition citant l'id 6
    // serait sautée (lieu inconnu) — elle doit rejoindre le nouvel id.
    adjust.undo();
    await drain();
    assert.equal(server.places[0].date, '2025-07-13');
});

test('suppression d’un lieu : ses entrées placeEdit sortent de l’historique', async () => {
    const { adjust, server, state } = harness();
    seedPlace(state, server, { id: 9, name: 'Belvédère' });

    await adjust.updatePlace(9, { name: 'Mont Baron' });
    await drain();
    assert.equal(adjust.depths().undo, 1);

    assert.equal(await adjust.deletePlace(9), true);
    await drain();
    // L'entrée d'édition du lieu disparu est morte : seule la suppression
    // reste annulable.
    assert.equal(adjust.depths().undo, 1);
});

test('moveStopToDay sur un lieu : rangs et date du lieu en un seul annuler', async () => {
    const { adjust, server, state } = harness();
    seedPlace(state, server, { id: 4, date: '2025-07-12' });
    state.ordered = {
        days: [
            { date: '2025-07-12', stops: [
                { key: 'place:4', kind: 'place', placeId: 4 },
                { key: 'gc:1', kind: 'find' },
            ] },
            { date: '2025-07-13', stops: [{ key: 'gc:2', kind: 'find' }] },
        ],
    };

    // Le lieu glissé au dimanche : sa date suit, les rangs sont écrits —
    // une seule entrée composite pour tout le geste.
    adjust.moveStopToDay(state.ordered.days[1], 'place:4', 0);
    await drain();
    assert.equal(server.places.find((p) => p.id === 4).date, '2025-07-13');
    assert.equal(server.overrides.find((o) => o.key === 'place:4')?.rank, 0);
    assert.equal(adjust.depths().undo, 1);

    adjust.undo();
    await drain();
    assert.equal(server.places.find((p) => p.id === 4).date, '2025-07-12');
    assert.equal(server.overrides.length, 0);
    assert.equal(adjust.depths().undo, 0);
    assert.equal(adjust.depths().redo, 1);
});
