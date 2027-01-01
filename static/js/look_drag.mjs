// Regard libre des vues 3D (Parcours, « Mes Géocaches ») : pendant la lecture,
// glisser sur la carte pivote le regard, un double-clic le réaligne. Le geste
// seul ; l'écart et la pose appartiennent à la vue.

// `enabled()` : le geste a cours. `onTurn(bearing, pitch)` : écart à ajouter, en
// degrés. `onRealign()` renvoie true si elle a réaligné. Renvoie la coupure.
export function bindLookDrag(canvas, { enabled, onTurn, onRealign }) {
    let drag = null;

    function cancel() {
        if (!drag) return;
        const { pointerId } = drag;
        drag = null;
        try {
            if (canvas.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
        } catch (_) {
            // Le pointeur peut déjà être parti (annulation système, sortie de
            // la page) : la fin du geste ne dépend pas de cette libération.
        }
    }
    const cancelWhenHidden = () => { if (document.hidden) cancel(); };

    function onDown(event) {
        if (!enabled()) return;
        if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return;
        drag = { pointerId: event.pointerId, button: event.button, x: event.clientX, y: event.clientY };
        // Sans capture, un relâchement au-dessus d'un panneau ou hors de la
        // carte n'arrive jamais au canevas : le retour de la souris, bouton
        // pourtant levé, continuait de pivoter le regard.
        try { canvas.setPointerCapture(event.pointerId); } catch (_) {}
    }

    function onMove(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        // Garde-fou même si un pointerup est perdu malgré la capture (copie
        // d'écran système, geste interrompu par le navigateur, souris
        // débranchée) : aucun bouton suivi enfoncé = le geste est terminé.
        const mask = event.pointerType === 'mouse' && drag.button === 2 ? 2 : 1;
        if (event.pointerType === 'mouse' && (event.buttons & mask) === 0) {
            cancel();
            return;
        }
        const dx = event.clientX - drag.x;
        const dy = event.clientY - drag.y;
        drag.x = event.clientX;
        drag.y = event.clientY;
        // Sensibilité proche du pivot natif : traverser la vue en largeur
        // tourne le regard d'un demi-tour, en hauteur d'un quart. Glisser
        // vers le haut monte le regard vers l'horizon.
        onTurn((dx * 180) / canvas.clientWidth, -(dy * 90) / canvas.clientHeight);
    }

    const onUp = (event) => { if (drag?.pointerId === event.pointerId) cancel(); };
    const onDblclick = (event) => { if (enabled() && onRealign()) event.preventDefault(); };

    const listeners = [
        [canvas, 'pointerdown', onDown], [canvas, 'pointermove', onMove],
        [canvas, 'pointerup', onUp], [canvas, 'pointercancel', onUp],
        [canvas, 'lostpointercapture', onUp], [canvas, 'dblclick', onDblclick],
        [window, 'blur', cancel], [document, 'visibilitychange', cancelWhenHidden],
    ];
    for (const [target, type, fn] of listeners) target.addEventListener(type, fn);
    return () => {
        for (const [target, type, fn] of listeners) target.removeEventListener(type, fn);
        cancel();
    };
}
