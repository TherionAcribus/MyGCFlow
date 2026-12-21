// Caméra de la lecture du parcours : suivi du géocacheur (pose pré-rendu
// de parcours_camera.mjs), sauvegarde et restitution de la vue autour de la
// lecture, suspension quand l'utilisateur reprend la main (sauf pendant une
// capture), préchargement des tuiles de la suite.
//
// L'état du moteur arrive par `getState()` ; la carte et la capture par
// deps — pas d'import de parcours_data.js.
import { CAMERA_FOLLOW, FRAMING_FRAME } from './parcours_timeline.mjs';
import { cameraPoseAt } from './parcours_camera.mjs';

// deps : { getState, getMap, isRecording, prefetchTiles, onSuspended? }
export function createParcoursCamera(deps) {
    const S = () => deps.getState();

    let savedView = null;
    let cameraSuspended = false;
    let cameraBound = false;
    let prefetchBucket = null;
    // > 0 pendant que la caméra pose sa pose : les change:* de la vue qui en
    // découlent ne sont pas un geste utilisateur.
    let applyingPose = 0;

    function withViewSet(apply) {
        applyingPose++;
        try { apply(); } finally { applyingPose--; }
    }

    // Toute transition de suspension est signalée : c'est elle qui affiche
    // ou retire le bouton « Reprendre le suivi ».
    function setSuspended(next) {
        if (cameraSuspended === next) return;
        cameraSuspended = next;
        deps.onSuspended?.(next);
    }

    function following() {
        const { clock, playback, timeline } = S();
        return clock.running && playback.camera === CAMERA_FOLLOW && !cameraSuspended && !!timeline;
    }

    // Début de lecture : la vue courante est gardée pour la fin.
    function begin() {
        const view = deps.getMap()?.getView();
        savedView = view ? { center: view.getCenter(), resolution: view.getResolution() } : null;
        setSuspended(false);
        prefetchBucket = null;
    }

    // Fin de lecture : la vue d'avant, sauf si l'utilisateur a repris la
    // main.
    function end() {
        const view = deps.getMap()?.getView();
        if (view && savedView && S().playback.camera === CAMERA_FOLLOW && !cameraSuspended) {
            withViewSet(() => {
                view.setCenter(savedView.center);
                view.setResolution(savedView.resolution);
            });
        }
        savedView = null;
        setSuspended(false);
    }

    // Carte déplacée ou zoomée à la main pendant la lecture : la caméra la
    // laisse. Pendant une capture en revanche, un geste parasite ne doit pas
    // figer la caméra pour tout le reste de la vidéo — la pose est reposée à
    // l'image suivante, la suspension serait silencieuse et définitive.
    function bindSuspension(map) {
        if (cameraBound) return;
        cameraBound = true;
        const suspend = () => {
            if (deps.isRecording()) return;
            // Vue 3D : le glisser y pivote le regard de la caméra 3D, il ne
            // déplace pas la carte 2D — la suspension n'y a aucun sens, et
            // son bouton « Reprendre le suivi » couvrirait la carte sans
            // rien pouvoir reprendre (constat lot 3 de la caméra 3D).
            if (deps.isView3d?.()) return;
            const { clock, playback } = S();
            if (clock.running && playback.camera === CAMERA_FOLLOW) setSuspended(true);
        };
        map.on('pointerdrag', suspend);
        map.getViewport().addEventListener('wheel', suspend, { passive: true });
        // Les gestes qui changent la vue sans pointerdrag ni molette —
        // double-clic, pincement, clavier, maj+glisser, tout autre recadrage
        // — suspendent aussi : un changement que la caméra n'a pas posé
        // elle-même est forcément extérieur.
        const foreignChange = () => { if (!applyingPose) suspend(); };
        const view = map.getView();
        view.on('change:center', foreignChange);
        view.on('change:resolution', foreignChange);
        view.on('change:rotation', foreignChange);
    }

    // Appelée par mapgl.js avant chaque rendu (updatePointAppearClock). La
    // pose posée en pré-rendu s'applique à l'image suivante : en capture
    // image par image, `leadMs` (une image) la fait tomber sur la bonne.
    function camera(leadMs = 0, msPerDay = 1) {
        const { timeline, currentQ, playback } = S();
        if (!following()) return false;
        const map = deps.getMap();
        const size = map?.getSize();
        const perDay = Math.max(1e-3, Number(msPerDay) || 1);
        const q = currentQ + Math.max(0, Number(leadMs) || 0) / perDay;
        // Constantes de temps de la caméra en secondes d'écran (dixième de ms :
        // une piste par valeur sert le cache sans l'inonder). Le cadrage
        // (serré/équilibré/large) est relu à chaque image.
        const timing = {
            msPerDay: Math.round(perDay * 10) / 10,
            frame: FRAMING_FRAME[playback?.framing] ?? 1,
        };
        const pose = cameraPoseAt(timeline, q, size, timing);
        if (!pose) return false;
        const view = map.getView();
        const center = view.getCenter();
        const moved = !center || center[0] !== pose.center[0] || center[1] !== pose.center[1]
            || view.getResolution() !== pose.resolution;
        if (moved) {
            withViewSet(() => {
                view.setCenter(pose.center);
                view.setResolution(pose.resolution);
            });
        }
        // Tuiles de la suite chargées d'avance (une demande par seconde
        // d'écran, 1,5 s plus loin).
        const bucket = Math.floor((q * perDay) / 1000);
        if (bucket !== prefetchBucket) {
            prefetchBucket = bucket;
            const ahead = cameraPoseAt(timeline, q + 1500 / perDay, size, timing);
            if (ahead) deps.prefetchTiles(ahead.center, ahead.zoom);
        }
        return moved;
    }

    return {
        begin,
        end,
        bindSuspension,
        camera,
        following,
        suspended: () => cameraSuspended,
        unsuspend: () => setSuspended(false),
    };
}
