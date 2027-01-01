import test from 'node:test';
import assert from 'node:assert/strict';
import { angle, buildStory, dayAt, poseAt, slerp, toLatLon, toMapZoom, toVec, EARTH_KM } from '../../static/js/globe3d_story.mjs';

// Chez soi (Paris) pendant trois ans, une semaine en Californie, une aux Fidji.
function sample() {
    const p = { day: [], lat: [], lon: [] };
    const add = (day, lat, lon) => { p.day.push(day); p.lat.push(lat); p.lon.push(lon); };
    for (let d = 0; d < 1000; d += 7) { if (d === 497 || d === 700) continue; add(d, 48.8 + (d % 3) * 0.1, 2.3); }
    for (let d = 497; d < 503; d += 1) add(d, 37.7, -122.4);
    for (let d = 700; d < 706; d += 1) add(d, -17.8, 178 + (d % 2) * 3.5);     // à cheval sur le 180e
    return p;
}

test('chaque séjour lointain a sa scène et un temps d\'écran lisible', () => {
    const story = buildStory(sample(), { duration: 60 });
    assert.equal(story.scenes.length, 5);
    for (const s of story.scenes) assert.ok(s.end - s.start >= 1.5);
    assert.ok(Math.abs(story.duration - 60) < 0.01);
});

test('les caches apparaissent dans l\'ordre des jours, pendant leur scène', () => {
    const p = sample();
    const story = buildStory(p, { duration: 60 });
    const order = p.day.map((_, i) => i).sort((a, b) => p.day[a] - p.day[b]);
    for (let k = 1; k < order.length; k += 1) assert.ok(story.at[order[k]] >= story.at[order[k - 1]]);
    for (const s of story.scenes) for (const d of s.days) for (const { i } of d.items) {
        assert.ok(story.at[i] >= s.start - 1e-3 && story.at[i] <= s.end + 1e-3);
        assert.equal(dayAt(story, story.at[i] + 1e-3), p.day[i]);
    }
});

test('la caméra est continue, même au-delà du 180e méridien', () => {
    const story = buildStory(sample(), { duration: 60 });
    let prev = null;
    for (let t = 0; t <= story.duration; t += 1 / 60) {
        const q = poseAt(story, t);
        assert.ok([q.lat, q.lon, q.zoom, q.pitch].every(Number.isFinite));
        if (prev) {
            assert.ok(angle(toVec(prev.lat, prev.lon), toVec(q.lat, q.lon)) < 0.12, `saut à ${t}`);
            assert.ok(Math.abs(q.planetZoom - prev.planetZoom) < 0.12, `zoom à ${t}`);
        }
        prev = q;
    }
    const fiji = toLatLon(story.scenes[3].center);
    assert.ok(Math.abs(fiji.lon) > 178);
});

test('une vidéo courte regroupe les voyages au lieu de les empiler', () => {
    const long = buildStory(sample(), { duration: 120 });
    const short = buildStory(sample(), { duration: 15 });
    assert.ok(short.scenes.length < long.scenes.length);
    assert.ok(Math.abs(short.duration - 15) < 0.01);
});

test('cas limites : un seul point, aucun point, antipodes', () => {
    assert.equal(buildStory({ day: [], lat: [], lon: [] }), null);
    const one = buildStory({ day: [5], lat: [10], lon: [20] }, { duration: 20 });
    assert.ok(Number.isFinite(poseAt(one, 10).zoom));
    assert.ok(slerp([1, 0, 0], [-1, 0, 0], 0.5).every(Number.isFinite));
    assert.equal(toMapZoom(3, 0), 3);
    assert.ok(EARTH_KM > 6000);
});
