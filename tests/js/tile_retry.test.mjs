// Relances bornées des tuiles en échec (static/js/tile_retry.mjs) : backoff
// et jitter des délais, relance en place par tile.load() à l'échéance,
// épuisement (onExhausted), annulation sur succès, tuiles sorties de l'état
// ERROR ou détruites avant l'échéance, indépendance des comptes par tuile.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createTileRetryHandler } = await import('../../static/js/tile_retry.mjs');

const ERROR = 3;
const LOADED = 2;

// Horloge factice : capture les callbacks au lieu d'attendre, déclenchés à
// la main par fire(). `timers` : id -> { cb, delay } encore en attente.
function makeClock() {
    let nextId = 0;
    const timers = new Map();
    return {
        timers,
        setTimeoutFn(cb, delay) {
            const id = ++nextId;
            timers.set(id, { cb, delay });
            return id;
        },
        clearTimeoutFn(id) {
            timers.delete(id);
        },
        // Déclenche le callback du timer s'il est encore en attente.
        fire(id) {
            const pending = timers.get(id);
            if (!pending) return false;
            timers.delete(id);
            pending.cb();
            return true;
        },
        delayOf(id) {
            return timers.get(id)?.delay;
        },
        pendingIds() {
            return [...timers.keys()];
        },
    };
}

function fakeTile(state = ERROR) {
    return {
        state,
        disposed: false,
        loadCalls: 0,
        getState() { return this.state; },
        load() { this.loadCalls++; },
    };
}

// Handler câblé sur une horloge factice et un random déterministe (0.5 :
// délai exactement égal à la base — 0.75 + 0.5 * 0.5 = 1).
function makeHandler({ random = () => 0.5, onExhausted, maxRetries, baseDelaysMs } = {}) {
    const clock = makeClock();
    const handler = createTileRetryHandler({
        ...(maxRetries != null ? { maxRetries } : {}),
        ...(baseDelaysMs ? { baseDelaysMs } : {}),
        onExhausted,
        setTimeoutFn: clock.setTimeoutFn,
        clearTimeoutFn: clock.clearTimeoutFn,
        random,
    });
    return { clock, handler };
}

test('première erreur : timer dans la fenêtre de jitter de 1200 ms, load() à l’échéance', () => {
    for (const [random, min, max] of [[() => 0, 900, 900], [() => 0.5, 1200, 1200], [() => 0.999, 1499, 1500]]) {
        const { clock, handler } = makeHandler({ random });
        const tile = fakeTile();
        handler.handleError(tile);
        const ids = clock.pendingIds();
        assert.equal(ids.length, 1);
        const delay = clock.delayOf(ids[0]);
        assert.ok(delay >= 900 && delay <= 1500, `délai ${delay} dans [900, 1500]`);
        assert.ok(delay >= min - 1 && delay <= max + 1);
        assert.equal(tile.loadCalls, 0, 'pas de relance avant l’échéance');
        assert.equal(clock.fire(ids[0]), true);
        assert.equal(tile.loadCalls, 1, 'load() appelé une fois à l’échéance');
    }
});

test('deuxième erreur : délai autour de 5000 ms ; troisième : épuisement, un seul onExhausted', () => {
    const exhausted = [];
    const { clock, handler } = makeHandler({ onExhausted: (t) => exhausted.push(t) });
    const tile = fakeTile();

    // Erreur initiale + échéance de la 1re relance (1200 ms) : load() repart.
    handler.handleError(tile);
    clock.fire(clock.pendingIds()[0]);
    assert.equal(tile.loadCalls, 1);

    // La relance échoue à son tour : nouveau timer, au délai de 2e niveau.
    handler.handleError(tile);
    const ids = clock.pendingIds();
    assert.equal(ids.length, 1);
    const delay = clock.delayOf(ids[0]);
    assert.ok(delay >= 3750 && delay <= 6250, `délai ${delay} autour de 5000`);
    clock.fire(ids[0]);
    assert.equal(tile.loadCalls, 2);
    assert.equal(exhausted.length, 0, 'rien de compté avant l’épuisement');

    // La 2e relance échoue aussi : compte épuisé (maxRetries = 2).
    handler.handleError(tile);
    assert.equal(exhausted.length, 1, 'onExhausted appelé exactement une fois');
    assert.equal(exhausted[0], tile, 'onExhausted reçoit la tuile');
    assert.equal(clock.pendingIds().length, 0, 'plus aucun timer');
    assert.equal(handler.pendingCount(), 0);

    // Une erreur supplémentaire repart sur une série neuve (entrée retirée).
    handler.handleError(tile);
    assert.equal(clock.pendingIds().length, 1);
    assert.equal(exhausted.length, 1, 'onExhausted non rappelé');
});

test('handleSuccess pendant un timer en attente : annulé, jamais de load()', () => {
    const { clock, handler } = makeHandler();
    const tile = fakeTile();
    handler.handleError(tile);
    const id = clock.pendingIds()[0];
    handler.handleSuccess(tile);
    assert.equal(handler.pendingCount(), 0);
    assert.equal(clock.fire(id), false, 'le timer a été annulé');
    assert.equal(tile.loadCalls, 0);
});

test('tuile sortie de l’état ERROR avant l’échéance : pas de load(), entrée retirée', () => {
    const { clock, handler } = makeHandler();
    const tile = fakeTile();
    handler.handleError(tile);
    const id = clock.pendingIds()[0];
    tile.state = LOADED; // rechargée par ailleurs (ex. évinçée puis recréée)
    assert.equal(clock.fire(id), true, 'le timer part quand même');
    assert.equal(tile.loadCalls, 0, 'mais ne relance rien');
    // L'entrée a été retirée : une erreur ultérieure repart au premier délai.
    handler.handleError(tile);
    const ids = clock.pendingIds();
    assert.equal(ids.length, 1);
    assert.ok(clock.delayOf(ids[0]) <= 1500, 'série neuve, délai de 1re relance');
});

test('tuile disposed avant l’échéance : pas de load()', () => {
    const { clock, handler } = makeHandler();
    const tile = fakeTile();
    handler.handleError(tile);
    const id = clock.pendingIds()[0];
    tile.disposed = true;
    clock.fire(id);
    assert.equal(tile.loadCalls, 0);
});

test('erreur répétée pendant un timer en attente : un seul timer, l’ancien annulé', () => {
    const { clock, handler } = makeHandler();
    const tile = fakeTile();
    handler.handleError(tile);
    const first = clock.pendingIds()[0];
    handler.handleError(tile);
    const ids = clock.pendingIds();
    assert.equal(ids.length, 1, 'un seul timer actif');
    assert.notEqual(ids[0], first, 'l’ancien timer a été remplacé');
    assert.equal(clock.fire(first), false, 'l’ancien est annulé');
    // Le compte a avancé : le délai est celui du 2e niveau (~5000 ms).
    const delay = clock.delayOf(ids[0]);
    assert.ok(delay >= 3750 && delay <= 6250, `délai ${delay} autour de 5000`);
    clock.fire(ids[0]);
    assert.equal(tile.loadCalls, 1);
});

test('deux tuiles différentes ont des comptes indépendants', () => {
    const exhausted = [];
    const { clock, handler } = makeHandler({ onExhausted: (t) => exhausted.push(t) });
    const a = fakeTile();
    const b = fakeTile();

    // La tuile a épuise ses relances pendant que b n'en est qu'à la première.
    handler.handleError(a);
    clock.fire(clock.pendingIds()[0]);
    handler.handleError(b);
    handler.handleError(a);
    clock.fire(clock.pendingIds().find((id) => clock.delayOf(id) > 3000));
    handler.handleError(a);
    assert.deepEqual(exhausted, [a], 'seule a est épuisée');
    assert.equal(b.loadCalls, 0, 'b n’a pas encore atteint son échéance');
    assert.equal(handler.pendingCount(), 1, 'le timer de b est toujours en attente');
});

test('pendingCount() reflète les timers en attente', () => {
    const { clock, handler } = makeHandler();
    const a = fakeTile();
    const b = fakeTile();
    assert.equal(handler.pendingCount(), 0);
    handler.handleError(a);
    assert.equal(handler.pendingCount(), 1);
    handler.handleError(b);
    assert.equal(handler.pendingCount(), 2);
    // Échéance de a : le timer est consommé même si load() repart.
    clock.fire(clock.pendingIds()[0]);
    assert.equal(handler.pendingCount(), 1);
    handler.handleSuccess(b);
    assert.equal(handler.pendingCount(), 0);
});

test('indice au-delà du tableau de délais : le dernier délai est réutilisé', () => {
    const { clock, handler } = makeHandler({ maxRetries: 3, baseDelaysMs: [1000, 4000] });
    const tile = fakeTile();
    handler.handleError(tile);
    clock.fire(clock.pendingIds()[0]);
    handler.handleError(tile);
    clock.fire(clock.pendingIds()[0]);
    // 3e erreur → attempts = 3 → indice 2 borné au dernier délai (4000).
    handler.handleError(tile);
    const ids = clock.pendingIds();
    assert.equal(ids.length, 1);
    const delay = clock.delayOf(ids[0]);
    assert.ok(delay >= 3000 && delay <= 5000, `délai ${delay} autour de 4000`);
});
