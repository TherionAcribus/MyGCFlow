// Diagnostic affiché avant l'export du survol 3D : état des données et de la
// sortie, réduit à des décisions pures. La traduction et le rendu sont dans
// ui.js ; les compteurs sont relevés dans parcours_3d.js.

const positive = (value) => Math.max(0, Math.floor(Number(value) || 0));

function tileStatus({ missing = 0, errored = 0 }) {
    if (positive(errored) > 0) return 'error';
    if (positive(missing) > 0) return 'pending';
    return 'ok';
}

// Renvoie { items, warnings, hasError, summary }. `items` sont les quatre
// contrôles principaux ; `warnings` les informations de qualité qui ne
// bloquent pas l'export mais doivent être connues avant de le lancer.
// `summary` est la synthèse globale, par priorité décroissante :
//   error   — une tuile en erreur peut faire échouer la capture ;
//   pending — un contrôle est encore en cours (tuiles ou calculs en vol) :
//             la synthèse « aucun problème » serait mensongère tant que le
//             bilan n'est pas complet ;
//   warning — trajectoire dégradée, résolution plafonnée ou avertissements
//             informatifs : l'export est possible, avec des limites connues ;
//   ok      — tout est vérifié, rien à signaler.
export function buildExportDiagnostic({
    basemapMissing = 0,
    basemapErrored = 0,
    terrainEnabled = false,
    terrainMissing = 0,
    terrainErrored = 0,
    elevationLoading = false,
    elevationError = null,
    unknownElevations = 0,
    trajectoryReady = false,
    trajectoryPending = false,
    trajectoryError = null,
    resolution = null,
    estimatedLegs = 0,
} = {}) {
    const items = [];
    items.push({ key: 'basemap', status: tileStatus({ missing: basemapMissing, errored: basemapErrored }) });

    if (!terrainEnabled) {
        items.push({ key: 'terrain', status: 'disabled' });
    } else {
        items.push({ key: 'terrain', status: tileStatus({ missing: terrainMissing, errored: terrainErrored }) });
    }

    let trajectory = 'pending';
    if (trajectoryError || elevationError) trajectory = 'warning';
    else if (trajectoryReady) trajectory = 'ok';
    else if (!trajectoryPending && !elevationLoading) trajectory = 'warning';
    items.push({ key: 'trajectory', status: trajectory });

    let resolutionStatus = 'pending';
    if (resolution) resolutionStatus = resolution.limited ? 'warning' : 'ok';
    items.push({ key: 'resolution', status: resolutionStatus });

    const warnings = [];
    if (positive(estimatedLegs) > 0) warnings.push({ key: 'estimated', count: positive(estimatedLegs) });
    if (positive(unknownElevations) > 0) warnings.push({ key: 'elevations', count: positive(unknownElevations) });

    const hasError = items.some((item) => item.status === 'error');
    const hasPending = items.some((item) => item.status === 'pending');
    const hasWarning = items.some((item) => item.status === 'warning') || warnings.length > 0;
    return {
        items,
        warnings,
        hasError,
        summary: hasError ? 'error' : hasPending ? 'pending' : hasWarning ? 'warning' : 'ok',
    };
}
