// Relance bornée des tuiles de fond de carte en échec (basemaps.js).
//
// Une tuile qui échoue (coupure réseau, 429 Stadia, 5xx) resterait sinon un
// trou définitif dans la carte — et dans la vidéo en cours d'enregistrement.
// Fait OpenLayers 10 (vérifié dans static/vendor/ol/ol.js, ImageTile) :
// `tile.load()` sur une tuile en état ERROR recrée une `new Image` fraîche,
// ré-applique le crossOrigin et ré-invoke la tileLoadFunction — la tuile est
// donc relancée **en place**, et le renderer la reprend puisqu'elle est restée
// dans son cache. Le mécanisme couvre aussi les sources IGN, dont la
// tileLoadFunction custom (fetch, ignTileLoader) passe par le même état ERROR.
//
// Chaque tuile en échec est relancée au plus `maxRetries` fois, avec backoff
// (`baseDelaysMs`) et jitter ±25 % : quand la connexion tombe, des dizaines de
// tuiles échouent ensemble et des échéances identiques repartiraient en salves.
// L'échec n'est signalé (`onExhausted` — comptage/toast côté basemaps.js) que
// quand les relances sont épuisées : une tuile qui finit par charger ne compte
// rien. `handleSuccess` (tileloadend) retire la tuile du suivi.
//
// Module pur : aucune dépendance au DOM, à `ol` ni aux modules de l'app —
// les tuiles sont manipulées en duck-typing (getState(), load(), disposed).
// Testable sous Node (tests/js/tile_retry.test.mjs).

// États de tuile OpenLayers : 0 IDLE, 1 LOADING, 2 LOADED, 3 ERROR.
const TILE_STATE_ERROR = 3;

// Fabrique le gestionnaire de relances. `setTimeoutFn`/`clearTimeoutFn` et
// `random` sont injectables pour les tests (échéances déclenchées à la main,
// jitter déterministe).
export function createTileRetryHandler({
    maxRetries = 2,
    baseDelaysMs = [1200, 5000],
    onExhausted,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    random = Math.random,
} = {}) {
    // tuile -> { attempts, timer } ; `timer` est null quand la dernière
    // relance est partie (l'entrée survit pour compter les échecs suivants).
    const entries = new Map();

    function cancelTimer(entry) {
        if (entry && entry.timer != null) {
            clearTimeoutFn(entry.timer);
            entry.timer = null;
        }
    }

    function forget(tile, entry) {
        cancelTimer(entry);
        entries.delete(tile);
    }

    function handleError(tile) {
        if (!tile) return;
        let entry = entries.get(tile);
        const attempts = entry ? entry.attempts : 0;
        if (attempts >= maxRetries) {
            // Relances épuisées : c'est ici — et seulement ici — que l'échec
            // est compté (onExhausted → compteur/toast de basemaps.js).
            forget(tile, entry);
            if (typeof onExhausted === 'function') onExhausted(tile);
            return;
        }
        if (!entry) {
            entry = { attempts: 0, timer: null };
            entries.set(tile, entry);
        }
        entry.attempts = attempts + 1;
        // Une nouvelle erreur pendant qu'un timer est en attente ne doit pas
        // doubler les timers : l'ancien est annulé, reprogrammé avec le
        // compte mis à jour.
        cancelTimer(entry);
        const base = baseDelaysMs[Math.min(entry.attempts - 1, baseDelaysMs.length - 1)];
        const delay = base * (0.75 + random() * 0.5);
        entry.timer = setTimeoutFn(() => {
            if (entries.get(tile) !== entry) return; // entrée retirée/remplacée
            entry.timer = null;
            // Ne relancer que si la tuile attend toujours en état ERROR. Si
            // elle est passée ailleurs (rechargée par ailleurs, évinçée du
            // cache, détruite), la relancer serait inutile voire intempestif.
            if (tile.disposed === true
                || typeof tile.getState !== 'function'
                || tile.getState() !== TILE_STATE_ERROR) {
                entries.delete(tile);
                return;
            }
            tile.load();
        }, delay);
    }

    // tileloadend : la tuile a chargé — plus rien à relancer, compte remis à
    // zéro (une erreur bien plus tard repartira sur une série neuve).
    function handleSuccess(tile) {
        const entry = entries.get(tile);
        if (entry) forget(tile, entry);
    }

    function pendingCount() {
        let count = 0;
        for (const entry of entries.values()) {
            if (entry.timer != null) count++;
        }
        return count;
    }

    return { handleError, handleSuccess, pendingCount };
}
