// Survol 3D : expressions du trait parcouru (static/js/survol3d_map.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coloredProgressGradient, futureGradient, maskedProgressGradient, progressGradient, tileAreaCovered } from '../../static/js/survol3d_map.js';

const T = 'rgba(0, 0, 0, 0)';

test('trait d\'une couleur, coupé à la progression', () => {
    assert.deepEqual(progressGradient('#123456', 0.4), ['step', ['line-progress'], '#123456', 0.4, T]);
    // Progression nulle : seuil minimal (MapLibre refuse un seuil à 0 répété).
    assert.equal(progressGradient('#123456', 0)[3], 1e-9);
});

test('trait par trajet : couleurs aux débuts des trajets, coupé à la progression', () => {
    const stops = [{ at: 0, color: '#a' }, { at: 0.3, color: '#b' }, { at: 0.6, color: '#c' }];
    assert.deepEqual(coloredProgressGradient(stops, 0.5), ['step', ['line-progress'], '#a', 0.3, '#b', 0.5, T]);
    assert.deepEqual(coloredProgressGradient(stops, 1), ['step', ['line-progress'], '#a', 0.3, '#b', 0.6, '#c', 1, T]);
    assert.deepEqual(coloredProgressGradient(stops, 0.1), ['step', ['line-progress'], '#a', 0.1, T]);
});

test('trait d’une seule couleur calculée : conservée dans les deux sens du dégradé', () => {
    // Une liste réduite à un seuil n'est pas la couleur fixe du style : c'est
    // par exemple la température, identique sur tout un parcours.
    const stops = [{ at: 0, color: '#a' }];
    assert.deepEqual(coloredProgressGradient(stops, 0.5), ['step', ['line-progress'], '#a', 0.5, T]);
    assert.deepEqual(futureGradient(stops, 0.5, '#fallback'), ['step', ['line-progress'], T, 0.5, '#a']);
});

test('trait évidé aux segments estimés : transparent dedans, couleur dehors, coupé à la progression', () => {
    const stops = [{ at: 0, color: '#a' }, { at: 0.4, color: '#b' }];
    const spans = [[0.2, 0.3], [0.5, 0.6]];
    // Couleur #a jusqu'au premier segment, transparent dedans, #a reprend,
    // #b à son seuil, transparent dans le second segment, #b reprend,
    // transparent après la progression.
    assert.deepEqual(maskedProgressGradient(stops, spans, 0.8),
        ['step', ['line-progress'], '#a', 0.2, T, 0.3, '#a', 0.4, '#b', 0.5, T, 0.6, '#b', 0.8, T]);
    // Segment entamé par la progression : la tranche au-delà n'apparaît pas.
    assert.deepEqual(maskedProgressGradient(stops, spans, 0.55),
        ['step', ['line-progress'], '#a', 0.2, T, 0.3, '#a', 0.4, '#b', 0.5, T]);
    // Progression avant tout segment : rendu identique au dégradé simple.
    assert.deepEqual(maskedProgressGradient(stops, spans, 0.1),
        ['step', ['line-progress'], '#a', 0.1, T]);
    // Seuils strictement croissants dans tous les cas.
    for (const p of [0.25, 0.3, 0.45, 1]) {
        const expr = maskedProgressGradient(stops, spans, p);
        const seuils = expr.slice(3).filter((v) => typeof v === 'number');
        for (let i = 1; i < seuils.length; i++) assert.ok(seuils[i] > seuils[i - 1]);
    }
    // Tranches consécutives transparentes fusionnées : segment filant au-delà
    // de la progression — une seule bascule à transparent.
    const expr = maskedProgressGradient(stops, [[0.1, 1]], 0.5);
    assert.deepEqual(expr, ['step', ['line-progress'], '#a', 0.1, T]);
});

test('trait entièrement évidé : dégradé transparent mais valide pour MapLibre', () => {
    // Un « step » exige au moins une paire entrée/sortie : sans elle, le
    // trait parcouru d'un parcours 100 % estimé était rejeté par le style.
    assert.deepEqual(maskedProgressGradient([{ at: 0, color: '#a' }], [[0, 1]], 0.5),
        ['step', ['line-progress'], T, 1e-9, T]);
    // Même exigence hors progression, avec une couleur constante.
    assert.deepEqual(maskedProgressGradient([{ at: 0, color: '#a' }], [[0, 0]], 1),
        ['step', ['line-progress'], '#a', 1e-9, '#a']);
});

test('trait évidé : segments désordonnés et chevauchants, couleurs de longueur nulle', () => {
    const stops = [{ at: 0, color: '#a' }, { at: 0, color: '#b' }, { at: 0.5, color: '#c' }];
    const spans = [[0.6, 0.7], [0.2, 0.5], [0.1, 0.3]];
    assert.deepEqual(maskedProgressGradient(stops, spans, 0.8),
        ['step', ['line-progress'], '#b', 0.1, T, 0.5, '#c', 0.6, T, 0.7, '#c', 0.8, T]);
});

test('trajets de longueur nulle : seuils toujours strictement croissants', () => {
    const stops = [{ at: 0, color: '#a' }, { at: 0, color: '#b' }, { at: 0.5, color: '#c' }, { at: 0.5, color: '#d' }];
    const expr = coloredProgressGradient(stops, 0.8);
    assert.deepEqual(expr, ['step', ['line-progress'], '#b', 0.5, '#d', 0.8, T]);
    const seuils = expr.slice(3).filter((v) => typeof v === 'number');
    for (let i = 1; i < seuils.length; i++) assert.ok(seuils[i] > seuils[i - 1]);
});

test('couverture de tuile : parent complet, enfants seulement tous réunis', () => {
    const target = { z: 10, x: 100, y: 100 };
    // La tuile parente recouvre toute la surface, plus floue mais complète.
    assert.equal(tileAreaCovered(target, [{ z: 9, x: 50, y: 50 }]), true);
    // Une seule tuile enfant ne couvre qu'un quadrant : pas une carte complète.
    assert.equal(tileAreaCovered(target, [{ z: 11, x: 200, y: 200 }]), false);
    // Les quatre quadrants directs couvrent exactement la tuile.
    assert.equal(tileAreaCovered(target, [
        { z: 11, x: 200, y: 200 }, { z: 11, x: 201, y: 200 },
        { z: 11, x: 200, y: 201 }, { z: 11, x: 201, y: 201 },
    ]), true);
    // Couverture mixte : un quadrant est lui-même couvert par quatre petits-enfants.
    assert.equal(tileAreaCovered(target, [
        { z: 12, x: 400, y: 400 }, { z: 12, x: 401, y: 400 },
        { z: 12, x: 400, y: 401 }, { z: 12, x: 401, y: 401 },
        { z: 11, x: 201, y: 200 }, { z: 11, x: 200, y: 201 }, { z: 11, x: 201, y: 201 },
    ]), true);
    // Il manque un petit-enfant dans ce quadrant : surface partiellement vide.
    assert.equal(tileAreaCovered(target, [
        { z: 12, x: 400, y: 400 }, { z: 12, x: 401, y: 400 }, { z: 12, x: 400, y: 401 },
        { z: 11, x: 201, y: 200 }, { z: 11, x: 200, y: 201 }, { z: 11, x: 201, y: 201 },
    ]), false);
    // Une tuile voisine, même proche, ne couvre rien.
    assert.equal(tileAreaCovered(target, [{ z: 10, x: 101, y: 100 }]), false);
});
