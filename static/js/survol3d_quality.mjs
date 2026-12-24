// Qualité adaptative de l'aperçu 3D : la densité de rendu (pixelRatio) suit
// la puissance réelle de la machine, mesurée sur la lecture elle-même. Une
// lecture qui n'arrive pas à produire ses images est saccadée — positions
// pilotées par le temps, les images manquées ne rattrapent pas — et la
// densité est le levier dominant du coût GPU (le travail croît avec le
// carré de la densité). Pure et sans dépendance : les décisions sont aux
// tests unitaires, l'application dans parcours_3d.js.

// Fenêtre de mesure : assez longue pour lisser les à-coups de chargement,
// assez courte pour que l'adaptation reste discrète. Le pas de 0,7 divise
// presque par deux le travail de fragments à chaque cran ; le plancher
// absolu évite une image boueuse sans bénéfice. La remontée exige deux
// fenêtres confortables d'affilée — une machine juste ne doit pas osciller.
const WINDOW_MS = 2000;
const COOLDOWN_MS = 4000;
const STEP = 0.7;
const FLOOR = 0.4;
const LOW_FPS = 24;
const HIGH_FPS = 48;
// Cadences plausibles de la lecture : au-dessous, une image sautée ou un
// long gel n'est pas une cadence. Une machine très lente produit des frames
// très espacées — exactement le cas à adapter : elles restent mesurables
// jusqu'à deux secondes. Les pauses et seeks sont filtrés par l'appelant
// (position de lecture immobile), pas en jetant ces frames lentes.
const MIN_DT = 4;
const MAX_DT = 2000;
// Deux échantillons suffisent : à une frame par seconde, une fenêtre de
// deux secondes n'en produit jamais quatre — exiger davantage rendait les
// machines les plus lentes précisément impossibles à mesurer.
const MIN_SAMPLES = 2;

function median(values) {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

// screen : densité de l'écran (plafond). L'adaptateur ne fait que décider ;
// c'est l'appelant qui applique `ratio()` à la carte.
export function createQualityAdapter({ screen = 1, lowFps = LOW_FPS, highFps = HIGH_FPS, now = () => performance.now() } = {}) {
    let ratio = screen;
    let deltas = [];
    let windowStart = null;
    let cooldownUntil = 0;
    let highWindows = 0;
    let lastFps = null;

    function evaluate(nowMs) {
        const fps = (() => {
            const usable = deltas.filter((d) => d >= MIN_DT && d <= MAX_DT);
            deltas = [];
            if (usable.length < MIN_SAMPLES) return null;
            const med = median(usable);
            return med ? 1000 / med : null;
        })();
        if (fps === null) { highWindows = 0; return; }
        lastFps = fps;
        if (fps < lowFps && ratio > FLOOR + 1e-3) {
            ratio = Math.max(FLOOR, Math.round(ratio * STEP * 100) / 100);
            cooldownUntil = nowMs + COOLDOWN_MS;
            highWindows = 0;
        } else if (fps > highFps && ratio < screen - 1e-3) {
            highWindows += 1;
            if (highWindows >= 2) {
                ratio = Math.min(screen, Math.round((ratio / STEP) * 100) / 100);
                cooldownUntil = nowMs + COOLDOWN_MS;
                highWindows = 0;
            }
        } else {
            highWindows = 0;
        }
    }

    return {
        // Intervalle de la frame écoulée (ms). L'évaluation n'a lieu qu'en
        // fin de fenêtre et jamais pendant le refroidissement.
        observe(dtMs, nowMs = now()) {
            if (windowStart === null) windowStart = nowMs;
            if (Number.isFinite(dtMs)) deltas.push(dtMs);
            if (nowMs - windowStart >= WINDOW_MS) {
                if (nowMs >= cooldownUntil) evaluate(nowMs);
                else deltas = [];
                windowStart = nowMs;
            }
        },
        ratio: () => ratio,
        fps: () => lastFps,
    };
}
