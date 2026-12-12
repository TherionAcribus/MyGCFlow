// Mécanisme dispose→abort (static/js/tile_dispose_abort.mjs) : le dispose de
// la tuile aborte le controller de la tentative courante et chaîne le dispose
// d'origine ; une relance (nouveau controller posé sur la même tuile) ne
// cumule pas les couches — un seul dispose ne déclenche qu'un seul dispose
// d'origine et c'est le controller le plus récent qui est aborté.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { abortOnDispose } = await import('../../static/js/tile_dispose_abort.mjs');

// Controller factice duck-typé : abort() idempotent comme AbortController.
function fakeController() {
    return {
        aborted: false,
        abortCalls: 0,
        signal: { get aborted() { return false; } },
        abort() { this.abortCalls++; this.aborted = true; },
    };
}

// Tuile factice duck-typée : dispose() compte ses appels, à l'image de la
// destruction OpenLayers (la vraie est idempotent, cf. classe Disposable).
function fakeTile() {
    return {
        disposeCalls: 0,
        dispose() { this.disposeCalls++; },
    };
}

test("dispose() de la tuile déclenche controller.abort()", () => {
    const tile = fakeTile();
    const controller = fakeController();
    abortOnDispose(tile, controller);
    assert.equal(controller.abortCalls, 0);
    tile.dispose();
    assert.equal(controller.abortCalls, 1);
    assert.equal(controller.aborted, true);
});

test("le dispose d'origine de la tuile est bien appelé (chaînage)", () => {
    const tile = fakeTile();
    abortOnDispose(tile, fakeController());
    tile.dispose();
    assert.equal(tile.disposeCalls, 1);
});

test("une relance n'empile pas les couches : un seul dispose d'origine, controller le plus récent aborté", () => {
    const tile = fakeTile();
    const first = fakeController();
    const second = fakeController();
    // Première tentative, puis relance (tile.load() ré-invoke la
    // tileLoadFunction, cf. tile_retry.mjs) avec un controller neuf.
    abortOnDispose(tile, first);
    abortOnDispose(tile, second);
    tile.dispose();
    // Le patch n'est posé qu'une fois : le dispose d'origine n'est appelé
    // qu'une fois malgré les deux poses.
    assert.equal(tile.disposeCalls, 1);
    // Et c'est le controller de la tentative courante (la relance) qui est
    // aborté — l'ancien ne sert plus, son abort n'aurait rien annulé d'utile.
    assert.equal(second.abortCalls, 1);
    assert.equal(first.abortCalls, 0);
});

test("trois poses successives : toujours un seul dispose d'origine", () => {
    const tile = fakeTile();
    const controllers = [fakeController(), fakeController(), fakeController()];
    for (const controller of controllers) abortOnDispose(tile, controller);
    tile.dispose();
    assert.equal(tile.disposeCalls, 1);
    assert.equal(controllers[0].abortCalls, 0);
    assert.equal(controllers[1].abortCalls, 0);
    assert.equal(controllers[2].abortCalls, 1);
});

test("dispose appelé deux fois : abort idempotent, pas d'erreur", () => {
    const tile = fakeTile();
    const controller = fakeController();
    abortOnDispose(tile, controller);
    tile.dispose();
    // Un second dispose ne casse rien : abort() est idempotent (comme celui
    // d'AbortController) et la destruction OpenLayers chaînée l'est aussi
    // côté réel — ici le factice compte deux appels, sans conséquence.
    assert.doesNotThrow(() => tile.dispose());
    assert.equal(controller.aborted, true);
    assert.equal(tile.disposeCalls, 2);
});

test("tuile sans méthode dispose : rien à brancher, pas d'erreur", () => {
    assert.doesNotThrow(() => abortOnDispose({}, fakeController()));
    assert.doesNotThrow(() => abortOnDispose(null, fakeController()));
});

test("tuile dont le dispose initial est une méthode liée au contexte : le chaînage préserve this", () => {
    // dispose est bind au moment du patch : un dispose qui lit `this` de la
    // tuile (comme celui d'OpenLayers) reste correct après la surcharge.
    const tile = {
        destroyed: false,
        dispose() { this.destroyed = true; },
    };
    abortOnDispose(tile, fakeController());
    tile.dispose();
    assert.equal(tile.destroyed, true);
});
