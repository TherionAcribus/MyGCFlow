import test from 'node:test';
import assert from 'node:assert/strict';

import { saveSettingsPatch, makeDebouncedSettingsSaver, drainDebouncedSavers } from './static/js/settings_api.mjs';

// Serveur simulé : chaque appel est enregistré et sa réponse reste en attente
// jusqu'à ce que le test la débloque. Permet de vérifier ce qui part sur le
// réseau, et surtout quand.
function fakeServer({ ok = true, settings = null } = {}) {
    const calls = [];
    globalThis.fetch = (url, options) => {
        const call = { url, body: JSON.parse(options.body) };
        return new Promise(resolve => {
            call.respond = () => resolve({
                ok,
                json: async () => (settings ? { success: ok, settings } : {})
            });
            calls.push(call);
        });
    };
    return calls;
}

// Laisse tourner les microtâches en attente (les maillons de la file).
const flush = () => new Promise(resolve => setImmediate(resolve));

test('une seule requête est en vol à la fois', async () => {
    const calls = fakeServer();

    const first = saveSettingsPatch({ language: 'en' });
    const second = saveSettingsPatch({ theme: 'dark' });
    await flush();

    // Sans file d'attente, les deux `fetch` seraient déjà partis ensemble.
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body, { language: 'en' });

    calls[0].respond();
    assert.equal(await first, true);
    await flush();

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].body, { theme: 'dark' });
    calls[1].respond();
    assert.equal(await second, true);
});

test("l'ordre d'envoi suit l'ordre des appels, pas celui des réponses", async () => {
    const calls = fakeServer();

    // Le cas réel : blur puis Entrée sur le centre de carte enregistrent deux
    // fois le même champ. Si la première requête traîne et arrive en dernier,
    // c'est l'ancienne valeur qui reste enregistrée.
    const saves = [
        saveSettingsPatch({ map_default_zoom: 10 }),
        saveSettingsPatch({ map_default_zoom: 11 }),
        saveSettingsPatch({ map_default_zoom: 12 }),
    ];

    for (let i = 0; i < saves.length; i++) {
        await flush();
        assert.equal(calls.length, i + 1);
        calls[i].respond();
    }

    await Promise.all(saves);
    assert.deepEqual(calls.map(c => c.body.map_default_zoom), [10, 11, 12]);
});

test('un échec ne bloque pas les écritures suivantes', async () => {
    const calls = fakeServer({ ok: false });

    const failed = saveSettingsPatch({ theme: 'dark' });
    const next = saveSettingsPatch({ language: 'fr' });
    await flush();

    calls[0].respond();
    assert.equal(await failed, false);
    await flush();

    assert.equal(calls.length, 2);
    calls[1].respond();
    assert.equal(await next, false);
});

test('un patch vide ne part pas sur le réseau', async () => {
    const calls = fakeServer();

    assert.equal(await saveSettingsPatch(null), true);
    assert.equal(await saveSettingsPatch('nope'), true);

    assert.equal(calls.length, 0);
});

test('le cache est remplacé par les valeurs retenues du serveur', async () => {
    // Le serveur borne fps à 60 et renvoie l'état corrigé : le cache doit
    // refléter 60, pas le 120 du patch brut.
    const settings = { recording: { fps: 60, bitrate_mbps: 6 }, theme: 'system' };
    const calls = fakeServer({ settings });
    globalThis.window = {};

    const save = saveSettingsPatch({ recording: { fps: 120 } });
    await flush();
    calls[0].respond();
    assert.equal(await save, true);

    assert.equal(window.userSettings.recording.fps, 60);
    // L'état complet remplace le cache : les sous-clés non patchées survivent.
    assert.equal(window.userSettings.recording.bitrate_mbps, 6);
});

test('une réponse sans état retombe sur la fusion du patch', async () => {
    const calls = fakeServer();
    globalThis.window = { userSettings: { theme: 'system' } };

    const save = saveSettingsPatch({ theme: 'dark' });
    await flush();
    calls[0].respond();
    assert.equal(await save, true);

    assert.equal(window.userSettings.theme, 'dark');
});

test('la fermeture récupère les écritures encore débouncées', async () => {
    // Le minuteur de 500 ms n'a pas encore tiré : sans envoi de secours, la
    // modification serait perdue si la page se ferme maintenant.
    const calls = fakeServer();
    const saver = makeDebouncedSettingsSaver(400);

    let resolved = null;
    saver({ animation: { camera_follow_mode: 'days' } }).then(ok => { resolved = ok; });
    await flush();
    assert.equal(calls.length, 0);

    const patch = drainDebouncedSavers();
    assert.deepEqual(patch, { animation: { camera_follow_mode: 'days' } });
    await flush();
    assert.equal(resolved, true);
});

test('une écriture vidée pour la fermeture ne repart pas une seconde fois', async () => {
    // Le minuteur est annulé par le vidage : sinon, la page restaurée depuis
    // le bfcache renverrait le même patch quelques centaines de ms plus tard.
    const calls = fakeServer();
    const saver = makeDebouncedSettingsSaver(20);

    saver({ theme: 'dark' });
    await flush();
    drainDebouncedSavers();

    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(calls.length, 0);
});

test('plusieurs savers sont fusionnés dans le patch de secours', async () => {
    fakeServer();
    const recordingSaver = makeDebouncedSettingsSaver(400);
    const statsSaver = makeDebouncedSettingsSaver(400);

    recordingSaver({ recording: { fps: 24 } });
    statsSaver({ stats: { enabled: false } });

    const patch = drainDebouncedSavers();
    assert.deepEqual(patch, { recording: { fps: 24 }, stats: { enabled: false } });
});

test('sans écriture en attente, rien à envoyer à la fermeture', async () => {
    assert.equal(drainDebouncedSavers(), null);
});

test('le minuteur débouncé envoie normalement sans fermeture', async () => {
    // Garde-fou du chemin habituel : le vidage de secours ne doit pas le
    // perturber.
    const calls = fakeServer();
    const saver = makeDebouncedSettingsSaver(15);

    saver({ theme: 'dark' });
    await new Promise(resolve => setTimeout(resolve, 30));

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body, { theme: 'dark' });
});
