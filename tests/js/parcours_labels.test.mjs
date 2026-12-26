// Bilan de journée (dayDiagnostic, static/js/parcours_labels.mjs) : accord
// singulier/pluriel des heures sûres (« 1 heure sûre » / « n heures sûres »).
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

const { dayDiagnostic } = await import('../../static/js/parcours_labels.mjs');
const { LOG_ORDER_TRUSTED } = await import('../../static/js/parcours_reconstruct.mjs');

// Journée minimale : dayDiagnostic ne lit que legs[].km, manual et les
// champs de diagnostics (logOrder, logRatio, anchors, compressed,
// clockBacktrack).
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
