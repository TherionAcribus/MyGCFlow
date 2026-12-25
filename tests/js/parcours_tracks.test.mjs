// Traces GPS d'un parcours (static/js/parcours_tracks.mjs).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REASON_GPS, REASON_TRACK, reconstructParcours } from '../../static/js/parcours_reconstruct.mjs';
import { buildParcoursTimeline, headAt, legCut } from '../../static/js/parcours_timeline.mjs';
import {
    OFFSET_COMPUTER,
    OFFSET_EVIDENCE,
    OFFSET_MANUAL,
    OFFSET_PHOTOS,
    computerUtcOffset,
    gpsAnchors,
    localClock,
    locatePhotosOnTracks,
    matchStopsToTracks,
    passesNear,
    reconstructWithEvidence,
    resolveUtcOffset,
    trackDiagnosis,
    trackLegPaths,
    trackPositionAt,
} from '../../static/js/parcours_tracks.mjs';
import {
    MATCH_TRACK,
    cameraOffsets,
    suggestPhotoPlaces,
    withTrackPositions,
} from '../../static/js/parcours_photos.mjs';

// Repère : x en centaines de mètres vers l'est, y vers le nord, autour de
// (5°, 45°).
const LON_PER_100M = 0.1 / (111.195 * Math.cos(45 * Math.PI / 180));
const LAT_PER_100M = 0.1 / 111.195;
const lon = (x) => 5 + x * LON_PER_100M;
const lat = (y) => 45 + y * LAT_PER_100M;
const T0 = Date.UTC(2025, 6, 12, 8, 0, 0) / 1000;   // 12/07/2025 08:00 UTC
const pt = (x, y, minutes) => [lon(x), lat(y), T0 + minutes * 60];
const stop = (key, x, y = 0.2, extra = {}) => ({
    key, kind: 'find', type: 'Traditional Cache', lon: lon(x), lat: lat(y), logId: null, localTime: null, ...extra,
});

// Aller : A (x=0) à 08:00, pause de 10 min à B (x=10) de 08:20 à 08:30,
// C (x=20) à 08:50 ; retour rapide par B (09:10) jusqu'à A (09:30).
const TRACK = {
    id: 7,
    segments: [[
        pt(0, 0, 0), pt(10, 0, 20), pt(10.05, 0, 25), pt(10, 0, 30), pt(20, 0, 50),
        pt(10, 0, 70), pt(0, 0, 90),
    ]],
};
const DAYS = [{ date: '2025-07-12', stops: [stop('A', 0), stop('B', 10), stop('C', 20)] }];

test('heure locale d’un instant UTC', () => {
    assert.deepEqual(localClock(T0, 120), { date: '2025-07-12', minutes: 600 });
    assert.deepEqual(localClock(T0, -9 * 60), { date: '2025-07-11', minutes: 23 * 60 });
});

test('passages : tronçons à moins du rayon, distance au tronçon et heure interpolée', () => {
    // À mi-chemin entre deux points gardés (simplifiés), à 20 m de la trace.
    const passes = passesNear([lon(5), lat(0.2)], [TRACK], 100);
    assert.equal(passes.length, 2);  // aller et retour
    const [aller] = passes;
    assert.ok(Math.abs(aller.minD - 20) < 0.5, String(aller.minD));
    const closest = aller.pieces.reduce((a, b) => (b.d < a.d ? b : a));
    assert.ok(Math.abs(closest.t - (T0 + 10 * 60)) < 2);
    assert.deepEqual(passesNear([lon(5), lat(5)], [TRACK], 100), []);
});

// La résolution du décalage expose désormais un resolver par journée :
// assertions sur ses champs plutôt que sur la forme entière (forDay est
// une fonction, perDay une Map).
const offsetFields = (res) => ({ minutes: res.minutes, source: res.source, uniform: res.uniform });

test('décalage UTC : réglage, EXIF des photos, Labs sur la trace, ordinateur', () => {
    const recon = reconstructParcours({ days: DAYS });
    assert.deepEqual(offsetFields(resolveUtcOffset({ parcours: { utc_offset_minutes: -300 } })),
        { minutes: -300, source: OFFSET_MANUAL, uniform: true });
    const exif = resolveUtcOffset({ photos: [{ offsetMinutes: 120 }, { offsetMinutes: 60 }, { offsetMinutes: 120 }] });
    assert.deepEqual(offsetFields(exif), { minutes: 120, source: OFFSET_PHOTOS, uniform: true });
    // Une étape Lab validée à 10:20 (heure murale), là où la trace passe à
    // 08:20 UTC : UTC+2.
    const withLab = reconstructParcours({
        days: [{ date: '2025-07-12', stops: [stop('L', 10, 0.1, { kind: 'lab', type: 'Lab Cache', localTime: '10:22' })] }],
    });
    assert.deepEqual(offsetFields(resolveUtcOffset({ tracks: [TRACK], reconstructed: withLab })),
        { minutes: 120, source: OFFSET_EVIDENCE, uniform: true });
    const fallback = resolveUtcOffset({ tracks: [TRACK], reconstructed: recon });
    assert.equal(fallback.source, OFFSET_COMPUTER);
    assert.ok(Number.isFinite(fallback.minutes));
});

test('décalage UTC par journée : photos, indices et ordinateur suivent le changement d’heure ou de fuseau', () => {
    // Voyage à cheval sur deux fuseaux : les photos de l'appareil (recalé
    // par le téléphone, ou ajusté à la main) notent +120 le premier jour,
    // +60 les suivants. Chaque journée du parcours prend SON décalage ;
    // une journée sans photo prend celui du jour photographié le plus
    // proche.
    const photos = [
        { takenAt: '2026-10-24T10:00:00', offsetMinutes: 120 },
        { takenAt: '2026-10-24T11:00:00', offsetMinutes: 120 },
        { takenAt: '2026-10-26T10:00:00', offsetMinutes: 60 },
    ];
    const days = ['2026-10-24', '2026-10-25', '2026-10-26'].map((date) => ({ date, stops: [] }));
    const recon = reconstructParcours({ days });
    const res = resolveUtcOffset({ photos, reconstructed: recon });
    assert.equal(res.source, OFFSET_PHOTOS);
    assert.equal(res.uniform, false);
    assert.equal(res.forDay('2026-10-24'), 120);
    assert.equal(res.forDay('2026-10-25'), 120);   // jour sans photo : le 24 est plus proche que le 26 (égalité : le plus tôt)
    assert.equal(res.forDay('2026-10-26'), 60);
    assert.equal(res.minutes, 120);                 // représentatif : premier jour
    assert.deepEqual([...res.perDay], [['2026-10-24', 120], ['2026-10-25', 120], ['2026-10-26', 60]]);
    // Le réglage manuel reste uniforme, quel que soit le jour.
    const manual = resolveUtcOffset({ parcours: { utc_offset_minutes: -300 }, photos, reconstructed: recon });
    assert.equal(manual.forDay('2026-10-26'), -300);
    assert.equal(manual.uniform, true);
    // Indices sur la trace (Labs, photos situées) : groupés par jour mural.
    // Le 24 à 10:22 murales là où la trace passe à 08:22 UTC (+120) ;
    // le 26 à 09:22 murales à 08:22 UTC (+60).
    const evRecon = reconstructParcours({ days: [
        { date: '2026-10-24', stops: [stop('L1', 10, 0.1, { kind: 'lab', type: 'Lab Cache', localTime: '10:22' })] },
        { date: '2026-10-26', stops: [stop('L2', 10, 0.1, { kind: 'lab', type: 'Lab Cache', localTime: '09:22' })] },
    ] });
    // La trace passe sur l'étape à 08:22 UTC les deux jours (un point
    // toutes les deux minutes, le plus près à mi-tronçon).
    const at822 = (day) => Date.UTC(2026, 9, day, 8, 22) / 1000;
    const pass822 = (day) => [
        [lon(9.9), lat(0.1), at822(day) - 120],
        [lon(10.1), lat(0.1), at822(day) + 120],
    ];
    const twoDays = { id: 3, segments: [pass822(24), pass822(26)] };
    const ev = resolveUtcOffset({ tracks: [twoDays], reconstructed: evRecon });
    assert.equal(ev.source, OFFSET_EVIDENCE);
    assert.equal(ev.forDay('2026-10-24'), 120);
    assert.equal(ev.forDay('2026-10-26'), 60);
    // Ordinateur : évalué à chaque date, pas figé au premier jour.
    const comp = resolveUtcOffset({ reconstructed: recon });
    assert.equal(comp.source, OFFSET_COMPUTER);
    assert.equal(comp.forDay('2026-10-24'), computerUtcOffset('2026-10-24'));
    assert.equal(comp.forDay('2026-10-26'), computerUtcOffset('2026-10-26'));
});

test('rattachement : le passage où l’on s’attarde, arrivée au plus près', () => {
    const recon = reconstructParcours({ days: DAYS });
    const matches = matchStopsToTracks(recon, [TRACK], 120);
    // B : l'aller (pause de 10 min) l'emporte sur le retour rapide.
    const b = matches.get('B');
    assert.equal(b.trackId, 7);
    assert.ok(Math.abs(b.minutes - (10 * 60 + 20)) < 1.5, String(b.minutes));
    assert.ok(b.dwellS >= 10 * 60);
    // A : départ (aller) et retour ont une durée voisine : le plus long gagne.
    assert.ok(matches.has('A'));
    assert.ok(Math.abs(matches.get('C').minutes - (10 * 60 + 50)) < 1.5);
    // Autre jour : rien.
    const nextDay = reconstructParcours({ days: [{ date: '2025-07-13', stops: [stop('B', 10)] }] });
    assert.equal(matchStopsToTracks(nextDay, [TRACK], 120).size, 0);
    // Trop loin : rien.
    const far = reconstructParcours({ days: [{ date: '2025-07-12', stops: [stop('Z', 10, 3)] }] });
    assert.equal(matchStopsToTracks(far, [TRACK], 120).size, 0);
});

test('rattachement : une ligne droite rapide ne compte que sa traversée du rayon', () => {
    // Cache en (0, 0). Une ligne droite à vitesse constante passe à 60 m
    // d'elle entre 08:00 et 08:08 (au plus près à 08:04) — la simplification
    // n'en garde que les deux bouts. Plus tard, vrai arrêt de 2 min à 3 m
    // (08:22 → 08:24). L'arrêt doit l'emporter : avant la correction, le
    // passage de 8 min comptait pour sa durée entière et calait l'étape à
    // 08:04.
    const track = {
        id: 9,
        segments: [
            [pt(-8, 0.6, 0), pt(8, 0.6, 8)],
            [pt(1, 1, 20), pt(0, 0.03, 22), pt(0.02, 0.04, 23), pt(0, 0.03, 24), pt(1, 1, 26)],
        ],
    };
    const days = [{ date: '2025-07-12', stops: [stop('S', 0, 0)] }];
    const recon = reconstructParcours({ days });
    const match = matchStopsToTracks(recon, [track], 120).get('S');
    assert.ok(match, 'étape rattachée');
    assert.ok(Math.abs(match.minutes - (10 * 60 + 22)) < 1.5, String(match.minutes));
    assert.ok(match.dwellS >= 2 * 60, String(match.dwellS));
    // La traversée à 60 m, elle, ne pèse qu'une minute tout au plus :
    // 160 m dans le rayon sur 1600 m parcourus en 8 min.
    const [driveBy] = passesNear([lon(0), lat(0)], [track], 100);
    assert.ok(Math.abs(driveBy.minD - 60) < 1, String(driveBy.minD));
    assert.ok(driveBy.dwellS < 60, String(driveBy.dwellS));
});

test('diagnostic d’une trace sans étape calée : hors des dates ou passage au large', () => {
    // Parcours d'un seul jour, le 12/07/2025, heure locale UTC+2 : la fenêtre
    // UTC court du 11/07 22:00 au 12/07 22:00.
    const diag = (track, extra = {}) => trackDiagnosis(track, {
        matchedCount: 0, dateStart: '2025-07-12', dateEnd: '2025-07-12', offsetMin: 120, hasStops: true, ...extra,
    });
    const timed = (start, end) => ({ id: 1, start, end });
    // Entièrement avant ou après la plage (en heure locale) : hors des dates.
    assert.equal(diag(timed('2025-07-05T08:00:00Z', '2025-07-05T11:00:00Z')), 'outside-range');
    assert.equal(diag(timed('2025-07-13T08:00:00Z', '2025-07-13T11:00:00Z')), 'outside-range');
    // Recouvrement partiel ou total sans correspondance : passage au large.
    assert.equal(diag(timed('2025-07-12T08:00:00Z', '2025-07-12T11:00:00Z')), 'no-pass');
    assert.equal(diag(timed('2025-07-11T20:00:00Z', '2025-07-12T09:00:00Z')), 'no-pass');
    assert.equal(diag(timed('2025-07-10T00:00:00Z', '2025-07-14T00:00:00Z')), 'no-pass');
    // Conversion du fuseau : finissant le 11/07 à 21:59 UTC (23:59 locale du
    // 11), la trace est hors plage ; à 22:01 UTC, c'est déjà le 12 à 00:01
    // locale — recouvrement.
    assert.equal(diag(timed('2025-07-11T18:00:00Z', '2025-07-11T21:59:00Z')), 'outside-range');
    assert.equal(diag(timed('2025-07-11T18:00:00Z', '2025-07-11T22:01:00Z')), 'no-pass');
    // À l'autre bout : le 12/07 à 22:01 UTC, c'est déjà le 13 en local.
    assert.equal(diag(timed('2025-07-12T21:59:00Z', '2025-07-12T23:00:00Z')), 'no-pass');
    assert.equal(diag(timed('2025-07-12T22:01:00Z', '2025-07-12T23:00:00Z')), 'outside-range');
    // Fuseau négatif : minuit local du 12 à UTC-5 = 12/07 05:00 UTC.
    assert.equal(diag(timed('2025-07-12T03:00:00Z', '2025-07-12T04:59:00Z'), { offsetMin: -300 }), 'outside-range');
    assert.equal(diag(timed('2025-07-12T03:00:00Z', '2025-07-12T05:01:00Z'), { offsetMin: -300 }), 'no-pass');
    // Une correspondance, ou rien à caler : pas de diagnostic.
    assert.equal(diag(timed('2025-07-05T08:00:00Z', '2025-07-05T11:00:00Z'), { matchedCount: 1 }), null);
    assert.equal(diag(timed('2025-07-05T08:00:00Z', '2025-07-05T11:00:00Z'), { hasStops: false }), null);
    // Plage de plusieurs jours : le lendemain du premier jour est dedans.
    assert.equal(diag(timed('2025-07-13T08:00:00Z', '2025-07-13T11:00:00Z'), { dateEnd: '2025-07-13' }), 'no-pass');
    // Dates ou instants illisibles : se taire plutôt qu'afficher faux.
    assert.equal(diag({ id: 1 }), null);
    assert.equal(diag(timed('garbage', '2025-07-12T11:00:00Z')), null);
    assert.equal(diag(timed('2025-07-05T08:00:00Z', '2025-07-05T11:00:00Z'), { dateStart: 'garbage' }), null);
    assert.equal(diag(timed('2025-07-05T08:00:00Z', '2025-07-05T11:00:00Z'), { dateEnd: null }), null);
    assert.equal(diag(timed('2025-07-05T08:00:00Z', '2025-07-05T11:00:00Z'), { offsetMin: NaN }), null);
});

test('vrai chemin entre deux étapes rattachées, dans l’ordre', () => {
    const recon = reconstructParcours({ days: DAYS });
    const matches = matchStopsToTracks(recon, [TRACK], 120);
    const paths = trackLegPaths(recon, matches, [TRACK]);
    const ab = paths.get('B>C') || paths.get('A>B');
    assert.ok(ab && ab.length >= 2);
    for (const [x] of ab) assert.ok(Number.isFinite(x));
});

test('position sur la trace à un instant : interpolée, marges, trous d’enregistrement', () => {
    const at = (minutes) => trackPositionAt([TRACK], T0 + minutes * 60);
    // Entre A (0 min) et B (20 min) : au quart du chemin.
    const quarter = at(5);
    assert.ok(Math.abs(quarter.lon - lon(2.5)) < 1e-9 && Math.abs(quarter.lat - lat(0)) < 1e-9, JSON.stringify(quarter));
    assert.equal(quarter.trackId, 7);
    // Marge de 2 min hors du segment : le bout ; au-delà, rien.
    assert.ok(Math.abs(at(-1.5).lon - lon(0)) < 1e-9);
    assert.equal(at(-3), null);
    assert.equal(at(93), null);
    // Trou : 45 min sans point entre deux positions à 1 km — rien ; une
    // longue pause au même endroit, si.
    const gap = { id: 1, segments: [[pt(0, 0, 0), pt(10, 0, 45)], [pt(20, 0, 50), pt(20.01, 0, 100)]] };
    assert.equal(trackPositionAt([gap], T0 + 20 * 60), null);
    assert.ok(trackPositionAt([gap], T0 + 75 * 60));
    assert.equal(trackPositionAt([TRACK], NaN), null);
});

test('photos d’appareil situées par la trace : rattachées à l’étape, proposées en lieu, jamais ancre', () => {
    // Appareil sans GPS, horloge en retard de 30 min, recalé : la photo
    // « 09:55 » est prise à 10:25 heure locale (08:25 UTC), pendant la pause à B.
    const cameras = [{ camera: 'Canon', offsetMinutes: 30 }];
    const photos = [
        { id: 1, takenAt: '2025-07-12T09:55:00', camera: 'Canon', lat: null, lon: null },
        // 08:05 UTC entre A et B, loin de toute étape : lieu proposé.
        { id: 2, takenAt: '2025-07-12T09:35:00', camera: 'Canon', lat: null, lon: null },
        // Sans heure : pas située.
        { id: 3, takenAt: null, camera: 'Nikon', lat: null, lon: null },
        // Hors de la trace (12:00 UTC) : pas située.
        { id: 4, takenAt: '2025-07-12T13:30:00', camera: 'Canon', lat: null, lon: null },
    ];
    const inputs = { parcours: { utc_offset_minutes: 120 }, days: DAYS, tracks: [TRACK], photos, cameras };
    const result = reconstructWithEvidence(inputs);
    assert.deepEqual([...result.photoPositions.keys()], [1, 2]);
    assert.equal(result.matches.get(1).key, 'B');
    assert.equal(result.matches.get(1).source, MATCH_TRACK);
    assert.deepEqual(result.matches.get(2), { key: null, source: null });
    assert.deepEqual(result.matches.get(3), { key: null, source: null });
    assert.deepEqual([...result.byStop], [['B', [1]]]);
    // L'heure de B reste celle de la trace (08:20 UTC = 10:20), pas celle de
    // la photo (10:25).
    const b = result.ordered.days[0].stops.find((s) => s.key === 'B');
    assert.equal(b.reason, REASON_TRACK);
    assert.equal(Math.round(b.arrivalMin), 10 * 60 + 20);
    // La photo 2 devient un lieu proposé, à sa position lue sur la trace.
    const placed = withTrackPositions(photos, result.photoPositions);
    const [place] = suggestPhotoPlaces(placed, result.matches, cameraOffsets(cameras), { dates: new Set(['2025-07-12']) });
    assert.deepEqual(place.photoIds, [2]);
    assert.ok(Math.abs(place.lon - lon(2.5)) < 1e-9);
    // Une position EXIF n'est jamais remplacée par celle de la trace.
    assert.equal(withTrackPositions([{ id: 1, lat: 1, lon: 2 }], result.photoPositions)[0].lat, 1);
    assert.equal(locatePhotosOnTracks(photos, [], cameraOffsets(cameras), 120).size, 0);
});

test('reconstruction : heures de la trace comme ancres, trajets sur la trace', () => {
    // Coude : de A vers le nord, puis vers l'est jusqu'à B.
    const corner = { id: 1, segments: [[pt(0, 0, 0), pt(0, 10, 20), pt(10, 10, 40)]] };
    const inputs = {
        parcours: { utc_offset_minutes: 120 },
        days: [{ date: '2025-07-12', stops: [stop('A', 0, 0), stop('B', 10, 10)] }],
        tracks: [corner],
    };
    const result = reconstructWithEvidence(inputs);
    const [a, b] = result.ordered.days[0].stops;
    assert.equal(a.arrivalMin, 600);
    assert.equal(Math.round(b.arrivalMin), 640);
    assert.equal(b.reason, REASON_TRACK);
    assert.equal(b.confidence, 'anchored');
    assert.deepEqual(offsetFields(result.utcOffset), { minutes: 120, source: OFFSET_MANUAL, uniform: true });
    const tl = buildParcoursTimeline(result.ordered, { legPaths: result.legPaths });
    const leg = tl.legs[0];
    assert.equal(leg.mode, 'track');
    assert.ok(Math.abs(leg.km - 2) < 0.01, String(leg.km));     // 1 km + 1 km, pas √2
    // À mi-trajet, le géocacheur est au coude, pas sur la diagonale.
    const mid = headAt(tl, (leg.startQ + leg.endQ) / 2);
    assert.ok(Math.abs(mid.lon - lon(0)) < 1e-6 && Math.abs(mid.lat - lat(10)) < 1e-6, JSON.stringify(mid));
    assert.deepEqual(legCut({ path: [[0, 0], [1, 0], [2, 0]], cum: [0, 1, 2] }, 0.75), { index: 1, f: 0.5 });
});

test('heures du GPS : ancres en heure locale, avant la trace, ordre réglé', () => {
    // Saisie des logs A, B, C, mais le GPS dit C (08:00 UTC), A (09:00), B (10:30).
    const days = [{ date: '2025-07-12', stops: [
        stop('A', 0, 0, { logId: 1, gpsTime: '2025-07-12T09:00:00Z' }),
        stop('B', 3, 0, { logId: 2, gpsTime: '2025-07-12T10:30:00Z' }),
        stop('C', 6, 0, { logId: 3, gpsTime: '2025-07-12T08:00:00Z' }),
        // Heure du GPS d'un autre jour local : ignorée.
        stop('D', 9, 0, { logId: 4, gpsTime: '2025-07-12T23:30:00Z' }),
    ] }];
    const result = reconstructWithEvidence({ parcours: { utc_offset_minutes: 120 }, days });
    assert.deepEqual([...result.gpsAnchors], [['A', 660], ['B', 750], ['C', 600]]);
    // D, sans heure, s'insère au moindre détour : seules les ancres sont
    // vérifiées ici.
    const all = result.ordered.days[0].stops;
    const stops = all.filter((s) => s.key !== 'D');
    assert.deepEqual(stops.map((s) => s.key), ['C', 'A', 'B']);
    for (const s of stops) assert.equal(s.reason, REASON_GPS);
    assert.deepEqual(stops.map((s) => Math.round(s.arrivalMin)), [600, 660, 750]);
    assert.notEqual(all.find((s) => s.key === 'D').reason, REASON_GPS);
    // Sans décalage connu, aucune ancre.
    assert.equal(gpsAnchors(result.ordered, NaN).size, 0);
});

test('heures du GPS : priment sur la trace, cèdent à une heure épinglée', () => {
    const corner = { id: 1, segments: [[pt(0, 0, 0), pt(0, 10, 20), pt(10, 10, 40)]] };
    const inputs = {
        parcours: { utc_offset_minutes: 120 },
        days: [{ date: '2025-07-12', stops: [
            stop('A', 0, 0, { gpsTime: '2025-07-12T08:05:00Z' }),
            stop('B', 10, 10, { gpsTime: '2025-07-12T08:45:00Z' }),
        ] }],
        tracks: [corner],
        overrides: [{ key: 'B', pinnedTime: '11:00' }],
    };
    const [a, b] = reconstructWithEvidence(inputs).ordered.days[0].stops;
    assert.equal(a.reason, REASON_GPS);
    assert.equal(Math.round(a.arrivalMin), 10 * 60 + 5);   // pas 10:00 de la trace
    assert.equal(Math.round(b.arrivalMin), 11 * 60);        // épinglée
    assert.notEqual(b.reason, REASON_GPS);
});

test('rattachement et ancres GPS : chaque journée convertit avec son propre décalage', () => {
    // Parcours à cheval sur le changement d'heure : +120 le 24 octobre,
    // +60 le 26. Un arrêt près de la cache le 26 de 07:00 à 07:10 UTC est
    // à 08:00 locales (+60), pas 09:00 — c'était le bug du décalage unique.
    const t0 = Date.UTC(2026, 9, 26, 7, 0) / 1000;
    const track = { id: 5, segments: [[[lon(0), lat(0.01), t0], [lon(0.01), lat(0.01), t0 + 300], [lon(0), lat(0.01), t0 + 600]]] };
    const days = [
        { date: '2026-10-24', stops: [stop('V', 50, 50)] },
        { date: '2026-10-26', stops: [stop('S', 0, 0, { gpsTime: '2026-10-26T07:05:00Z' })] },
    ];
    const recon = reconstructParcours({ days });
    const forDay = (date) => (date === '2026-10-26' ? 60 : 120);
    const match = matchStopsToTracks(recon, [track], forDay).get('S');
    assert.ok(match, 'étape rattachée');
    assert.ok(Math.abs(match.minutes - 480) < 1.5, String(match.minutes));
    // Avec le décalage uniforme de la veille (+120), la même arrivée était
    // servie à 09:00 — une heure de trop.
    const uniform = matchStopsToTracks(recon, [track], 120).get('S');
    assert.ok(Math.abs(uniform.minutes - 540) < 1.5, String(uniform.minutes));
    // Pareil pour l'heure du GPS : 07:05 UTC → 08:05 locales le 26.
    assert.equal(gpsAnchors(recon, forDay).get('S'), 485);
    assert.equal(gpsAnchors(recon, 120).get('S'), 545);
    // Le resolver de resolveUtcOffset est accepté tel quel (forDay interne).
    assert.ok(matchStopsToTracks(recon, [track], { forDay }).has('S'));
});
