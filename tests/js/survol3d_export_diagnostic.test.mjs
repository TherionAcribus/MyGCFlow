// Diagnostic avant export du survol 3D : classement des contrôles, sans DOM.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildExportDiagnostic } from '../../static/js/survol3d_export_diagnostic.mjs';

const item = (diagnostic, key) => diagnostic.items.find((entry) => entry.key === key);

test('carte, relief, trajectoire et résolution prêts : bilan favorable', () => {
    const diagnostic = buildExportDiagnostic({
        terrainEnabled: true,
        trajectoryReady: true,
        resolution: { width: 1920, height: 1080, limited: false },
    });
    assert.deepEqual(diagnostic.items.map((entry) => entry.status), ['ok', 'ok', 'ok', 'ok']);
    assert.equal(diagnostic.hasError, false);
    assert.equal(diagnostic.summary, 'ok');
    assert.deepEqual(diagnostic.warnings, []);
});

test('contrôle encore en cours : la synthèse attend plutôt que d’annoncer « aucun problème »', () => {
    // Tuiles du fond encore en vol : le bilan n'est pas complet — avant la
    // correction de la synthèse, ce cas tombait sur « ok » si aucun
    // avertissement informatif ne l'accompagnait.
    const diagnostic = buildExportDiagnostic({
        basemapMissing: 2,
        terrainEnabled: true,
        trajectoryReady: true,
        resolution: { width: 1920, height: 1080, limited: false },
    });
    assert.equal(item(diagnostic, 'basemap').status, 'pending');
    assert.equal(diagnostic.hasError, false);
    assert.equal(diagnostic.summary, 'pending');
});

test('résolution plafonnée seule : la synthèse est un avertissement, pas « aucun problème »', () => {
    // Tous les trajets routés, aucune altitude inconnue : seul le plafond
    // de capture limite la sortie. La synthèse ne doit pas le contredire
    // (constat de revue : « Résolution plafonnée » au-dessus d'un
    // « Aucun problème détecté »).
    const diagnostic = buildExportDiagnostic({
        terrainEnabled: true,
        trajectoryReady: true,
        resolution: { width: 3840, height: 2160, limited: true },
    });
    assert.equal(item(diagnostic, 'resolution').status, 'warning');
    assert.equal(diagnostic.warnings.length, 0);
    assert.equal(diagnostic.summary, 'warning');
});

test('erreur et chargement simultanés : l’erreur prime dans la synthèse', () => {
    const diagnostic = buildExportDiagnostic({ basemapMissing: 3, basemapErrored: 1, estimatedLegs: 4 });
    assert.equal(diagnostic.hasError, true);
    assert.equal(diagnostic.summary, 'error');
});

test('tuiles du fond en erreur : contrôle bloquant distingué du simple chargement', () => {
    const loading = buildExportDiagnostic({ basemapMissing: 3 });
    assert.equal(item(loading, 'basemap').status, 'pending');
    assert.equal(loading.hasError, false);

    const failed = buildExportDiagnostic({ basemapMissing: 3, basemapErrored: 2 });
    assert.equal(item(failed, 'basemap').status, 'error');
    assert.equal(failed.hasError, true);
});

test('relief désactivé : non applicable, jamais une erreur', () => {
    const diagnostic = buildExportDiagnostic({ terrainEnabled: false, terrainMissing: 8, terrainErrored: 8 });
    assert.equal(item(diagnostic, 'terrain').status, 'disabled');
    assert.equal(diagnostic.hasError, false);
});

test('trajectoire dégradée et résolution plafonnée : avertissements non bloquants', () => {
    const diagnostic = buildExportDiagnostic({
        trajectoryError: 'sonde indisponible',
        resolution: { width: 1200, height: 900, limited: true },
    });
    assert.equal(item(diagnostic, 'trajectory').status, 'warning');
    assert.equal(item(diagnostic, 'resolution').status, 'warning');
    assert.equal(diagnostic.hasError, false);
});

test('trajets estimés et altitudes inconnues restent des avertissements informatifs', () => {
    const diagnostic = buildExportDiagnostic({ estimatedLegs: 12, unknownElevations: 7 });
    assert.deepEqual(diagnostic.warnings, [
        { key: 'estimated', count: 12 },
        { key: 'elevations', count: 7 },
    ]);
});
