// Bilan de journée (dayDiagnostic / dayDiagnosticParts / dayModeKm,
// static/js/parcours_labels.mjs) : accord singulier/pluriel des heures
// sûres, plage début → fin et durée, répartition des kilomètres par mode.
// Lancer : npm run test:unit (node --test, aucune dépendance).
// Sans globalThis.t, le t() de notifications.js renvoie le msgid français
// substitué — exactement ce qu'il faut pour vérifier l'accord.
import assert from 'node:assert/strict';
import { test } from 'node:test';

// pageLocale() lit document.documentElement.lang ; le chargement de
// notifications.js instancie un NotificationManager, qui crée son conteneur
// de toasts. Stub minimal couvrant les deux, avant l'import du module.
globalThis.document = {
    documentElement: { lang: 'fr' },
    createElement: () => ({}),
    body: { appendChild: () => {} },
};

const { dayDiagnostic, dayDiagnosticParts, dayModeKm } = await import('../../static/js/parcours_labels.mjs');
const { LOG_ORDER_TRUSTED } = await import('../../static/js/parcours_reconstruct.mjs');

// Journée minimale : dayDiagnostic ne lit que legs[].km, manual et les
// champs de diagnostics (logOrder, logRatio, anchors, compressed,
// clockBacktrack) — sans étapes, la plage horaire ne figure pas.
function day(anchors) {
    return {
        legs: [{ km: 1.2 }],
        manual: false,
        diagnostics: {
            logOrder: LOG_ORDER_TRUSTED,
            logRatio: 1,
            anchors,
            compressed: false,
            clockBacktrack: false,
        },
    };
}

test('une seule heure sûre : forme au singulier', () => {
    const text = dayDiagnostic(day(1));
    assert.ok(text.includes('1 heure sûre'), `attendu « 1 heure sûre » dans « ${text} »`);
    assert.ok(!text.includes('heures'), `pas de pluriel « heures » dans « ${text} »`);
});

test('deux heures sûres : forme au pluriel', () => {
    const text = dayDiagnostic(day(2));
    assert.ok(text.includes('2 heures sûres'), `attendu « 2 heures sûres » dans « ${text} »`);
});

test('aucune heure sûre : aucune mention', () => {
    const text = dayDiagnostic(day(0));
    assert.ok(!text.includes('heure'), `aucune mention « heure » dans « ${text} »`);
});

// Journée à heures connues : arrivée de 9 h 00 à 18 h 00, la dernière
// visite durant 32 min — la fin est le départ de la dernière étape.
function timedDay() {
    return {
        stops: [
            { arrivalMin: 9 * 60, visitMin: 10 },
            { arrivalMin: 18 * 60, visitMin: 32 },
        ],
        legs: [{ km: 4.2, mode: 'walk' }, { km: 8.2, mode: 'car' }],
        manual: false,
        diagnostics: {
            logOrder: LOG_ORDER_TRUSTED,
            logRatio: 1,
            anchors: 0,
            compressed: false,
            clockBacktrack: false,
        },
    };
}

test('début → fin : arrivée de la première étape, départ de la dernière', () => {
    const text = dayDiagnostic(timedDay());
    assert.ok(text.startsWith('09:00 → 18:32'), `attendu « 09:00 → 18:32 » en tête de « ${text} »`);
});

test('la durée suit la plage, entre parenthèses, au format « X h YY »', () => {
    const text = dayDiagnostic(timedDay());
    assert.ok(text.includes('09:00 → 18:32 (9 h 32)'), `attendu « (9 h 32) » dans « ${text} »`);
});

test('durée inférieure à l\'heure : forme « n min »', () => {
    const d = timedDay();
    d.stops = [{ arrivalMin: 9 * 60, visitMin: 10 }, { arrivalMin: 9 * 60 + 20, visitMin: 25 }];
    const text = dayDiagnostic(d);
    assert.ok(text.includes('(45 min)'), `attendu « (45 min) » dans « ${text} »`);
});

test('durée négative (heures qui reculent) : masquée, la plage reste', () => {
    const d = timedDay();
    d.stops = [{ arrivalMin: 18 * 60, visitMin: 10 }, { arrivalMin: 9 * 60, visitMin: 10 }];
    const text = dayDiagnostic(d);
    assert.ok(text.startsWith('18:00 → 09:10'), `plage attendue dans « ${text} »`);
    assert.ok(!text.includes('('), `aucune durée entre parenthèses dans « ${text} »`);
});

test('durée nulle : masquée', () => {
    const d = timedDay();
    d.stops = [{ arrivalMin: 9 * 60, visitMin: 0 }, { arrivalMin: 9 * 60, visitMin: 0 }];
    const text = dayDiagnostic(d);
    assert.ok(!text.includes('('), `aucune durée entre parenthèses dans « ${text} »`);
});

test('journée à une seule étape : fin = fin de sa visite', () => {
    const d = timedDay();
    d.stops = [{ arrivalMin: 9 * 60, visitMin: 15 }];
    const text = dayDiagnostic(d);
    assert.ok(text.startsWith('09:00 → 09:15 (15 min)'), `attendu « 09:00 → 09:15 (15 min) » dans « ${text} »`);
});

test('journée sans étapes : pas de plage horaire, le reste tient', () => {
    const text = dayDiagnostic(day(2));
    assert.ok(!text.includes('→'), `pas de plage horaire dans « ${text} »`);
    assert.ok(text.includes('2 heures sûres'), `verdicts conservés dans « ${text} »`);
});

test('deux modes au-dessus du seuil : les deux, du plus grand au plus petit', () => {
    const modes = dayModeKm({ legs: [{ km: 4.2, mode: 'walk' }, { km: 8.2, mode: 'car' }] });
    assert.deepEqual(modes, [{ mode: 'car', km: 8.2 }, { mode: 'walk', km: 4.2 }]);
});

test('les km d\'un même mode s\'additionnent', () => {
    const modes = dayModeKm({ legs: [{ km: 2, mode: 'walk' }, { km: 3, mode: 'walk' }, { km: 8, mode: 'car' }] });
    assert.deepEqual(modes, [{ mode: 'car', km: 8 }, { mode: 'walk', km: 5 }]);
});

test('un seul mode : pas de répartition', () => {
    assert.deepEqual(dayModeKm({ legs: [{ km: 4.2, mode: 'walk' }, { km: 2, mode: 'walk' }] }), []);
});

test('mode sous 0,05 km : ignoré — et la répartition tombe s\'il ne reste qu\'un mode', () => {
    const legs = [{ km: 4.2, mode: 'walk' }, { km: 0.03, mode: 'car' }];
    assert.deepEqual(dayModeKm({ legs }), []);
    // Le même tronçon un peu plus long fait réapparaître les deux modes.
    assert.deepEqual(dayModeKm({ legs: [{ km: 4.2, mode: 'walk' }, { km: 0.06, mode: 'car' }] }),
        [{ mode: 'walk', km: 4.2 }, { mode: 'car', km: 0.06 }]);
});

test('la répartition entre dans les parties, entre la distance et le verdict', () => {
    const parts = dayDiagnosticParts(timedDay());
    const modes = parts.filter((part) => part.mode);
    assert.equal(modes.length, 2);
    assert.deepEqual(modes.map((part) => part.mode), ['car', 'walk']);
    // km chiffré et texte préformaté pour le panneau, sans « km » répété.
    assert.equal(modes[0].kmText, '8,2');
    // Ordre d'affichage : plage horaire, distance totale, modes, verdicts.
    assert.equal(parts[0].text, '09:00 → 18:32 (9 h 32)');
    assert.equal(parts[1].text, '12,4 km');
    assert.equal(parts[2].mode, 'car');
    assert.equal(parts[3].mode, 'walk');
    assert.equal(parts[4].text, 'ordre de saisie des logs retenu');
    // La version texte seule (dayDiagnostic) ne porte pas la répartition.
    const text = dayDiagnostic(timedDay());
    assert.ok(!text.includes('8,2'), `pas de répartition par mode dans « ${text} »`);
});

test('mode straight : compté comme les autres', () => {
    const modes = dayModeKm({ legs: [{ km: 4.2, mode: 'walk' }, { km: 120, mode: 'straight' }] });
    assert.deepEqual(modes, [{ mode: 'straight', km: 120 }, { mode: 'walk', km: 4.2 }]);
});
