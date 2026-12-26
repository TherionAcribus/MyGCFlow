// Règle « Masquer les trajets courts » de la liste des étapes
// (isRoutineShortLeg, static/js/parcours_reconstruct.mjs) : un trajet est
// masqué quand TOUTES les conditions sont réunies — distance affichée
// strictement sous 0,5 km, mode effectif égal au mode doux du parcours,
// et rien de particulier (ni mode imposé, ni trace GPS, ni tracé prévu,
// ni points de passage, ni état de routage).
// Lancer : npm run test:unit (node --test, aucune dépendance).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ROUTINE_SHORT_LEG_KM, isRoutineShortLeg } from '../../static/js/parcours_reconstruct.mjs';

// Trajet routine type d'un power trail : 0,2 km à pied, mode doux à pied,
// rien de particulier.
const routine = {
    km: 0.2,
    mode: 'walk',
    softMode: 'walk',
    forced: null,
    path: null,
    planned: null,
    via: null,
    routeState: null,
};

test('trajet court routine : masqué', () => {
    assert.equal(isRoutineShortLeg(routine), true);
    // À vélo sur un parcours à vélo : même routine, masqué aussi.
    assert.equal(isRoutineShortLeg({ ...routine, mode: 'bike', softMode: 'bike' }), true);
    // Limite stricte : un cheveu sous 0,5 km est masqué.
    assert.equal(isRoutineShortLeg({ ...routine, km: 0.4999 }), true);
});

test('distance au seuil ou au-delà : visible', () => {
    assert.equal(isRoutineShortLeg({ ...routine, km: ROUTINE_SHORT_LEG_KM }), false);
    assert.equal(isRoutineShortLeg({ ...routine, km: 0.5 }), false);
    assert.equal(isRoutineShortLeg({ ...routine, km: 1.2 }), false);
    // Distance inconnue : ne masque jamais.
    assert.equal(isRoutineShortLeg({ ...routine, km: NaN }), false);
});

test('mode inhabituel : visible', () => {
    // La voiture sur un parcours à pied sort de la routine, même sur 100 m.
    assert.equal(isRoutineShortLeg({ ...routine, mode: 'car' }), false);
    // À pied sur un parcours à vélo : inhabituel aussi.
    assert.equal(isRoutineShortLeg({ ...routine, mode: 'walk', softMode: 'bike' }), false);
    assert.equal(isRoutineShortLeg({ ...routine, mode: 'straight' }), false);
});

test('mode imposé : visible', () => {
    assert.equal(isRoutineShortLeg({ ...routine, forced: 'walk' }), false);
    assert.equal(isRoutineShortLeg({ ...routine, forced: 'straight' }), false);
});

test('trace GPS : visible', () => {
    assert.equal(isRoutineShortLeg({ ...routine, path: [[6.1, 45.9], [6.1005, 45.9]] }), false);
});

test('tracé prévu : visible, même détaché', () => {
    assert.equal(isRoutineShortLeg({ ...routine, planned: { plannedId: 1, name: 'Boucle' } }), false);
    assert.equal(isRoutineShortLeg({ ...routine, planned: { plannedId: 1, name: 'Boucle', detached: true } }), false);
});

test('points de passage : visible', () => {
    assert.equal(isRoutineShortLeg({ ...routine, via: [[6.1, 45.9]] }), false);
});

test('état de routage particulier : visible (erreur, attente, calcul, pas de route)', () => {
    assert.equal(isRoutineShortLeg({ ...routine, routeState: 'error' }), false);
    assert.equal(isRoutineShortLeg({ ...routine, routeState: 'pending' }), false);
    assert.equal(isRoutineShortLeg({ ...routine, routeState: 'loading' }), false);
    assert.equal(isRoutineShortLeg({ ...routine, routeState: 'no-route' }), false);
    // « ready » est l'état permanent de tout trajet routé : rien de
    // particulier, un trajet à itinéraire calculé se masque comme un autre.
    assert.equal(isRoutineShortLeg({ ...routine, routeState: 'ready' }), true);
});
