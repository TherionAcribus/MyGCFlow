// Envoi des images d'une capture et suivi des tâches serveur, partagés par la
// carte et le survol 3D (static/js/frame_upload.mjs, static/js/task_poll.mjs).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createFrameUploader, imageFileName } from '../../static/js/frame_upload.mjs';
import { pollTaskStatus } from '../../static/js/task_poll.mjs';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

function fakeFetch(responder) {
    const calls = [];
    globalThis.fetch = async (url, options = {}) => {
        calls.push({ url: String(url), options });
        return responder(String(url), options, calls.length);
    };
    return calls;
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('nom des images : compteur sur `numberSize` chiffres', () => {
    assert.equal(imageFileName(7, 4), 'image_0007.webp');
    assert.equal(imageFileName(12345, 4), 'image_12345.webp');
});

test('lot : un multipart pour plusieurs images, session et compteurs joints', async () => {
    const calls = fakeFetch(() => json(200, { success: true }));
    const uploader = createFrameUploader({ batchSize: 3, maxWaitMs: 0, baseUrl: 'http://x' });
    const blob = new Blob(['a'], { type: 'image/webp' });
    await Promise.all([1, 2, 3].map((counter) => uploader.add({ blob, counter, numberSize: 4, sessionId: 's1' })));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://x/upload_images');
    const form = calls[0].options.body;
    assert.deepEqual(form.getAll('counters'), ['1', '2', '3']);
    assert.equal(form.get('session'), 's1');
    assert.deepEqual(form.getAll('images').map((f) => f.name), ['image_0001.webp', 'image_0002.webp', 'image_0003.webp']);
});

test('nouvel essai sur une erreur serveur, abandon immédiat sur une erreur client', async () => {
    let calls = fakeFetch((url, options, n) => (n === 1 ? json(500, {}) : json(200, { success: true })));
    const blob = new Blob(['a']);
    const uploader = createFrameUploader({ batchSize: 1, maxWaitMs: 0, retries: 2 });
    await uploader.add({ blob, counter: 1, numberSize: 4 });
    assert.equal(calls.length, 2);
    calls = fakeFetch(() => json(413, {}));
    const failing = createFrameUploader({ batchSize: 1, maxWaitMs: 0, retries: 3 });
    await assert.rejects(failing.add({ blob, counter: 2, numberSize: 4 }), /413/);
    assert.equal(calls.length, 1);
});

test('suivi de tâche : progression relayée, résultat à la fin, échec remonté', async () => {
    const seen = [];
    fakeFetch((url, options, n) => json(200, n < 3
        ? { state: 'running', progress: n * 40, message: 'encodage' }
        : { state: 'finished', result: { file: 'film.mp4' } }));
    const result = await pollTaskStatus('abc', { intervalMs: 1, baseUrl: 'http://x', onProgress: (p) => seen.push(p) });
    assert.deepEqual(result, { file: 'film.mp4' });
    assert.deepEqual(seen, [40, 80]);
    fakeFetch(() => json(200, { state: 'failed', error: 'disque plein' }));
    await assert.rejects(pollTaskStatus('abc', { intervalMs: 1 }), /disque plein/);
    fakeFetch(() => json(404, {}));
    await assert.rejects(pollTaskStatus('abc', { intervalMs: 1, t: () => 'perdue' }), /perdue/);
});
