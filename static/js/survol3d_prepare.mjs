// Préparation de la carte d'un survol 3D : modes et décisions pures —
// l'application (poses visitées, fenêtre d'attente) est dans parcours_3d.js,
// les décisions aux tests unitaires.

// quick   — démarrage rapide : les premières secondes seulement, denses. La
//           suite se charge en vol : le mouvement continu ne demande que la
//           lisière de la vue, et le freinage de la lecture couvre les trous.
// smooth  — lecture fluide : tout le parcours, mais en poses espacées (le
//           champ de la caméra recouvre largement d'une pose à la suivante)
//           et au délai par pose resserré.
// full    — complète : poses denses et délai large, le comportement
//           historique — long sur un grand voyage ou un fond lent.
export const PREPARE_MODES = Object.freeze({
    quick: { seconds: 20, fraction: 0.3, idleMs: 10_000 },
    smooth: { seconds: null, fraction: 0.75, idleMs: 4_000 },
    full: { seconds: null, fraction: 0.3, idleMs: 10_000 },
});

// Valeur du réglage → mode. Les booléens historiques sont honorés : cochée,
// la case d'alors préparait tout (full) ; décochée, l'utilisateur voulait
// démarrer vite (quick). Valeur inconnue : smooth, le défaut.
export function prepareModeOf(setting) {
    if (setting === true) return 'full';
    if (setting === false) return 'quick';
    return PREPARE_MODES[setting] ? setting : 'smooth';
}

// Poses retenues pour le mode : toutes, ou celles des premières secondes —
// la première au moins, pour que la lecture s'ouvre sur du connu.
export function preparePoses(poses, mode) {
    if (!PREPARE_MODES[mode] || PREPARE_MODES[mode].seconds == null) return poses;
    const seconds = PREPARE_MODES[mode].seconds;
    return poses.filter((pose, i) => i === 0 || pose.t <= seconds);
}

// Une préparation n'est mémorisée comme faite que si elle s'est achevée sans
// délai dépassé : des poses parties au bout du délai sans leurs tuiles
// doivent être retentées — les tuiles déjà chargées rendent la reprise
// rapide. Écourtée ou annulée, elle n'est évidemment pas faite.
export function preparationMemorable({ timeouts = 0, skipped = false, aborted = false } = {}) {
    return !skipped && !aborted && timeouts === 0;
}
