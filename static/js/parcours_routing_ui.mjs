// Carte « Itinéraires » de la page Parcours : activation, fournisseur
// (FOSSGIS / openrouteservice), clé ORS, calcul des routes des trajets
// (requêtes chaînées côté serveur, cache de page par clé de trajet), état
// affiché (progression, « Réessayer », « Arrêter », « Recalculer »).
//
// Le cache et les requêtes utiles au parcours ouvert vivent ici ;
// `computeRuns` est appelé par la reconstruction, qui y lit chemins et durées
// déjà connus. Réglages persistés dans `parcours_routing` (settings_api) ;
// reconstruction et chronologie sont injectées — pas d'import de
// parcours_data.js.
import { showConfirmation, showToast, t } from './notifications.js';
import { saveSettingsPatch } from './settings_api.mjs';
import { cacheKey, pendingRuns, routeEffects, routeRuns, runsForLeg } from './parcours_routing.mjs';

const el = (id) => document.getElementById(id);
const emptyEffects = () => ({ hints: new Map(), paths: new Map(), drafts: new Map(), autoLines: new Map(), states: new Map(), missing: 0 });
// Trajets d'une liste de requêtes : un trajet à points de passage y compte
// plusieurs tronçons, mais un seul trajet.
const legCount = (runs) => new Set(runs.flatMap((run) => [
    ...(run.legs?.map((leg) => leg.key) || run.keys),
    ...(run.lines || []).map((line) => line.key),
])).size;

// deps : { getState, fetchJson, adjustmentsLocked, receiveAdjustments,
//   rebuild, renderStops, applyTimeline, clockRunning, deferTimeline,
//   syncAttribution }
export function createParcoursRouting(deps) {
    const S = () => deps.getState();

    let routeCache = new Map();  // cacheKey(profil, « from>to ») → réponse du serveur
    let routeRunsNow = [];       // requêtes utiles au parcours ouvert
    let routeEffectsNow = emptyEffects();
    let routeState = { state: 'idle', message: '' };
    let routeSeq = 0;
    let activeLoop = 0;  // seq de la boucle de calcul en vol, 0 sinon
    let activeLegKeys = new Set();  // trajets (« from>to ») de la requête en vol
    let routeRevision = 0;
    let cacheStats = null;       // relevé du cache serveur (tous parcours)

    // Contenu du cache serveur : relevé au premier rendu puis après chaque
    // calcul (les résultats partiels d'un échec sont gardés eux aussi).
    async function loadCacheStats() {
        try {
            cacheStats = await deps.fetchJson('/api/parcours/routes/cache');
        } catch (error) {
            console.warn('[PARCOURS] Relevé du cache d’itinéraires indisponible :', error);
            cacheStats = null;
        }
        render();
    }

    function config() {
        const raw = window.userSettings?.parcours_routing || {};
        return {
            enabled: raw.enabled === true,
            provider: raw.provider === 'ors' ? 'ors' : 'fossgis',
            orsKeySet: raw.ors_key_set === true,
            hiking: raw.foot_profile === 'hiking',
        };
    }

    // Écrit le patch puis remet la valeur complète dans window.userSettings
    // (saveSettingsPatch y remplace la clé par le seul patch). Attendre cette
    // promesse avant de demander un itinéraire : le serveur lit `enabled`.
    async function save(patch) {
        const current = window.userSettings?.parcours_routing || {};
        const next = { ...current, ...patch };
        if ('ors_key' in patch) {
            next.ors_key_set = !!patch.ors_key;
            delete next.ors_key;
        }
        if (window.userSettings) window.userSettings.parcours_routing = next;
        const ok = await saveSettingsPatch({ parcours_routing: patch });
        if (window.userSettings) window.userSettings.parcours_routing = next;
        return ok;
    }

    // Calcule (côté serveur, cache compris) les itinéraires des trajets qui
    // en manquent, puis rejoue le parcours. Une erreur suspend les nouvelles
    // tentatives jusqu'à une action de l'utilisateur (« Recalculer »,
    // réglage) : sinon chaque reconstruction relancerait un fournisseur en
    // panne. `onlyKey` (« from>to ») restreint la demande aux tronçons d'un
    // seul trajet — action « Recalculer ce trajet », toujours forcée.
    async function ensure({ force = false, onlyKey = null } = {}) {
        const { selectedId, ordered } = S();
        if (!config().enabled || !selectedId || !ordered) {
            render();
            return false;
        }
        // Erreur ou annulation : suspendues jusqu'à une action de
        // l'utilisateur.
        if ((routeState.state === 'error' || routeState.state === 'cancelled') && !force) return false;
        // Une boucle à la fois : un geste pendant le calcul ne le relance
        // pas — les trajets nouvellement utiles seront demandés à sa fin
        // (chaîne rebuild → applyTimeline → ensureRoutes). « Recalculer »
        // global (force) la tue et repart aussitôt ; le recalcul ciblé, lui,
        // attendra plutôt que de jeter une requête déjà partie chez le
        // fournisseur.
        if (activeLoop) {
            if (!force || onlyKey) return false;
            routeSeq++;
        }
        // Suites sans tronçon à demander (lignes droites imposées seules) :
        // jamais envoyées, même au recalcul.
        let runs;
        if (onlyKey) {
            const targeted = runsForLeg(routeRunsNow, onlyKey).filter((run) => run.keys.length > 0);
            runs = force ? targeted : pendingRuns(targeted, routeCache);
        } else {
            runs = force ? routeRunsNow.filter((run) => run.keys.length > 0) : pendingRuns(routeRunsNow, routeCache);
        }
        if (runs.length === 0) {
            render();
            return false;
        }
        // Recalcul ciblé pendant une suspension (échec ou annulation) : si
        // d'autres trajets restent non calculés à la fin, l'état suspendu
        // est restauré — la réussite de ce seul trajet ne doit pas faire
        // disparaître le diagnostic global. S'il ne reste rien, l'état
        // repasse naturellement à « prêt ».
        const suspended = onlyKey && (routeState.state === 'error' || routeState.state === 'cancelled')
            ? { ...routeState } : null;
        const seq = ++routeSeq;
        activeLoop = seq;
        if (!force && !onlyKey && runs.length >= 2) {
            // Cache de page vide à l'ouverture : relire d'un coup le cache
            // serveur de toutes les suites. Les journées en voiture alternent
            // marche et voiture à chaque cache — sans cette relecture, chaque
            // suite déjà connue coûterait tout de même un aller-retour.
            let batch = null;
            try {
                batch = await deps.fetchJson('/api/parcours/routes', {
                    method: 'POST',
                    body: JSON.stringify({ batch: runs.map((run) => ({ profile: run.profile, waypoints: run.waypoints })) }),
                    timeoutMs: 300_000,
                });
            } catch (error) {
                // Optimisation seulement : la boucle séquentielle ci-dessous
                // reprendra les mêmes suites.
                console.warn('[PARCOURS] Relecture groupée du cache d’itinéraires impossible :', error);
            }
            if (seq === routeSeq) {
                // Tuée pendant l'attente : rien n'est rangé — la fin de
                // boucle tuée (finally puis reprise par ensure) fait le reste.
                const usable = batch && Array.isArray(batch.results) && batch.results.length === runs.length;
                if (batch && !usable) {
                    console.warn('[PARCOURS] Réponse inattendue de la relecture groupée des itinéraires :', batch);
                }
                // Même garde que la boucle contre la fenêtre de changement
                // de fournisseur : une réponse de l'ancien n'est pas gardée.
                if (usable && batch.provider === config().provider) {
                    runs.forEach((run, r) => {
                        (batch.results[r]?.legs || []).forEach((leg, i) => {
                            if (leg) routeCache.set(cacheKey(run.profile, run.keys[i]), leg);
                        });
                    });
                    runs = pendingRuns(runs, routeCache);
                    // Les trajets relus passent tout de suite à « calculé » dans
                    // la liste, avant les calculs réellement manquants.
                    routeEffectsNow = routeEffects(routeRunsNow, routeCache);
                    render();
                    deps.renderStops();
                }
            }
        }
        const total = runs.reduce((n, run) => n + run.keys.length, 0);
        let done = 0;
        let message = '';
        let failed = false;
        // Préchargement silencieux : spinner et progression ne s'affichent
        // que s'il reste des suites à calculer — une ouverture entièrement
        // servie du cache ne flashe pas la progression pour zéro trajet,
        // mais passe quand même par la fin normale ci-dessous (les
        // itinéraires relus y sont appliqués : durées, chemins). Garde de
        // séquence : tuée pendant le préchargement, « loading » n'écrase
        // pas la suspension posée entre-temps (annulation, erreur) — la
        // reprise par ensure() en fin de boucle tuée s'y fie.
        if (runs.length > 0 && seq === routeSeq) {
            routeState = { state: 'loading', message: '', done, total };
            render();
        }
        try {
            for (const run of runs) {
                if (seq !== routeSeq) break;  // tuée pendant le préchargement : ne pas repartir pour un POST
                // Seuls les trajets de la requête en vol sont « en cours » ;
                // les suivants restent « en attente » dans la liste.
                activeLegKeys = new Set((run.legs || []).map((leg) => leg.key).filter(Boolean));
                deps.renderStops();
                let body;
                try {
                    body = await deps.fetchJson('/api/parcours/routes', {
                        method: 'POST',
                        body: JSON.stringify({ profile: run.profile, waypoints: run.waypoints, force }),
                        // Le serveur chaîne des appels fournisseur temporisés
                        // (throttle + découverte des trajets sans route).
                        timeoutMs: 300_000,
                    });
                } catch (error) {
                    message = error.message;
                    failed = true;
                    break;
                }
                if (seq !== routeSeq) break;  // tuée : rien n'est gardé, rattrapage après le finally
                body.legs.forEach((leg, i) => {
                    // Pendant la fenêtre où un changement de fournisseur
                    // vient d'être fait côté page mais pas encore persisté
                    // côté serveur, la réponse peut venir de l'ancien
                    // fournisseur — ne pas la garder.
                    if (leg && body.provider === config().provider) routeCache.set(cacheKey(run.profile, run.keys[i]), leg);
                });
                done += run.keys.length;
                routeState = { state: 'loading', message: '', done, total };
                // Les trajets déjà reçus repassent tout de suite à « calculé »
                // ou « pas de route » dans la liste, sans attendre la fin de
                // la boucle (la reconstruction du parcours, elle, attend la fin).
                routeEffectsNow = routeEffects(routeRunsNow, routeCache);
                render();
                deps.renderStops();
                if (body.error) {
                    message = body.message || '';
                    failed = true;
                    break;
                }
            }
        } finally {
            if (activeLoop === seq) {
                activeLoop = 0;
                activeLegKeys = new Set();
            }
        }
        if (seq !== routeSeq) {
            // Tuée (réglage, annulation, autre parcours, recalcul) : l'appel
            // qui l'a remplacée ne couvre pas forcément tout — relire l'état
            // courant. Sans effet si un calcul est déjà reparti ou si l'état
            // suspend les relances (annulé, erreur, itinéraires désactivés).
            ensure();
            return false;
        }
        if (failed) routeState = { state: 'error', message };
        else if (suspended && pendingRuns(routeRunsNow, routeCache).length > 0) routeState = suspended;
        else routeState = { state: 'ready', message: '' };
        routeRevision++;
        loadCacheStats();
        if (deps.clockRunning()) {
            deps.deferTimeline();
            render();
            return true;
        }
        deps.rebuild();
        deps.renderStops();
        deps.applyTimeline();
        return true;
    }

    function render() {
        deps.syncAttribution();
        const { inputs } = S();
        const card = el('parcoursRoutingCard');
        if (!card) return;
        card.hidden = !inputs;
        const cfg = config();
        const enabled = el('parcoursRoutingEnabled');
        if (enabled) enabled.checked = cfg.enabled;
        const provider = el('parcoursRoutingProvider');
        if (provider) provider.value = cfg.provider;
        const keyRow = el('parcoursOrsKeyRow');
        if (keyRow) keyRow.hidden = cfg.provider !== 'ors';
        const key = el('parcoursOrsKey');
        if (key) key.placeholder = cfg.orsKeySet ? t('Clé enregistrée (la remplacer)') : t('Clé openrouteservice');
        // Sentiers de randonnée : profil foot-hiking d'openrouteservice ;
        // FOSSGIS n'a qu'un profil piéton — la case y reste visible, grisée,
        // pour dire que l'option existe.
        const hiking = el('parcoursRoutingHiking');
        if (hiking) {
            hiking.checked = cfg.hiking;
            hiking.disabled = cfg.provider !== 'ors';
        }
        const hikingHint = el('parcoursRoutingHikingHint');
        if (hikingHint) {
            hikingHint.textContent = cfg.provider === 'ors'
                ? t('Sentiers et chemins plutôt que les rues, même un peu plus longs.')
                : t('Avec openrouteservice seulement : FOSSGIS n’a qu’un profil piéton.');
        }
        const details = el('parcoursRoutingDetails');
        if (details) details.hidden = !cfg.enabled;
        const status = el('parcoursRoutingStatus');
        if (!status) return;
        status.classList.toggle('text-danger', routeState.state === 'error');
        const loading = cfg.enabled && routeState.state === 'loading';
        const cancel = el('btnParcoursRoutesCancel');
        if (cancel) cancel.hidden = !loading;
        // « Réessayer » : proposé après un échec ou une annulation — reprend
        // le calcul sans ignorer le cache, là où « Recalculer » redemande
        // tout.
        const retry = el('btnParcoursRoutesRetry');
        if (retry) retry.hidden = !(cfg.enabled && (routeState.state === 'error' || routeState.state === 'cancelled'));
        const progress = el('parcoursRoutesProgress');
        if (progress) {
            progress.hidden = !loading;
            progress.max = routeState.total || 1;
            progress.value = routeState.done || 0;
        }
        const routed = routeEffectsNow.paths.size;
        const legs = legCount(routeRunsNow);
        if (!cfg.enabled) status.textContent = '';
        else if (routeState.state === 'loading') {
            status.textContent = t('Calcul des itinéraires : ${done} / ${total} trajets…',
                { done: routeState.done || 0, total: routeState.total || '?' });
        }
        else if (routeState.state === 'error') status.textContent = routeState.message || t('Itinéraires indisponibles : trajets en ligne droite.');
        else if (routeState.state === 'cancelled') {
            status.textContent = t('Calcul interrompu : ${routed} trajets sur ${legs} gardent leurs itinéraires.', { routed, legs });
        }
        else {
            status.textContent = legs === 0
                ? t('Aucun trajet à calculer (trajets sur une trace ou en ligne droite).')
                : t('${routed} trajets sur ${legs} suivent les routes et chemins.', { routed, legs });
        }
        // Résumé lisible section repliée (en-tête de la section).
        const hint = el('parcoursRoutingHint');
        if (hint) {
            hint.textContent = cfg.enabled ? status.textContent : t('Désactivés : trajets en ligne droite');
            hint.classList.toggle('is-warning', cfg.enabled && routeState.state === 'error');
        }
        // Cache serveur (tous parcours) : ligne d'information et bouton de
        // purge, visibles seulement quand le relevé est connu et non vide.
        const cacheLine = el('parcoursRoutingCache');
        if (cacheLine) {
            const count = cacheStats?.count;
            cacheLine.textContent = !cfg.enabled || !Number.isFinite(count) ? ''
                : count === 0 ? t('Aucun itinéraire en cache.')
                : t('${n} itinéraires gardés en cache.', { n: count });
        }
        const clearCache = el('btnParcoursRoutesCacheClear');
        if (clearCache) {
            clearCache.hidden = !cfg.enabled || !(cacheStats?.count > 0)
                || routeState.state === 'loading';
        }
    }

    function bind() {
        const enabled = el('parcoursRoutingEnabled');
        enabled?.addEventListener('change', async () => {
            // Tue la boucle en vol : ses résultats seraient ceux de
            // l'ancien réglage.
            routeSeq++;
            const pid = S().selectedId;
            await save({ enabled: enabled.checked });
            routeState = { state: 'idle', message: '' };
            deps.receiveAdjustments({}, pid);
        });
        const provider = el('parcoursRoutingProvider');
        provider?.addEventListener('change', async () => {
            // Tue la boucle en vol : ses résultats seraient ceux de
            // l'ancien réglage.
            routeSeq++;
            const pid = S().selectedId;
            await save({ provider: provider.value });
            // Autre fournisseur, autres itinéraires : le cache de la page
            // repart.
            routeCache.clear();
            routeState = { state: 'idle', message: '' };
            deps.receiveAdjustments({}, pid);
        });
        const hiking = el('parcoursRoutingHiking');
        hiking?.addEventListener('change', async () => {
            // Tue la boucle en vol : ses résultats seraient ceux de
            // l'ancien réglage.
            routeSeq++;
            const pid = S().selectedId;
            await save({ foot_profile: hiking.checked ? 'hiking' : 'walking' });
            // Autres trajets à pied (gardés à part côté serveur) : le cache
            // de la page repart ; voitures et vélos reviennent du cache
            // serveur sans appel au service.
            routeCache.clear();
            routeState = { state: 'idle', message: '' };
            deps.receiveAdjustments({}, pid);
        });
        el('btnParcoursOrsKeySave')?.addEventListener('click', async () => {
            // Tue la boucle en vol : ses résultats seraient ceux de
            // l'ancien réglage.
            routeSeq++;
            const input = el('parcoursOrsKey');
            const value = (input?.value || '').trim();
            const pid = S().selectedId;
            await save({ ors_key: value });
            if (input) input.value = '';
            routeState = { state: 'idle', message: '' };
            deps.receiveAdjustments({}, pid);
        });
        el('btnParcoursRoutesRecompute')?.addEventListener('click', () => {
            if (deps.adjustmentsLocked()) return;
            routeState = { state: 'idle', message: '' };
            ensure({ force: true });
        });
        el('btnParcoursRoutesRetry')?.addEventListener('click', () => {
            if (deps.adjustmentsLocked()) return;
            routeState = { state: 'idle', message: '' };
            ensure();
        });
        el('btnParcoursRoutesCancel')?.addEventListener('click', () => {
            // La boucle meurt après sa requête en cours ; les itinéraires
            // déjà reçus restent en cache et s'affichent tout de suite.
            // Comme une erreur, l'annulation suspend les relances
            // automatiques — une reconstruction ne repartirait pas sans
            // « Recalculer ».
            routeSeq++;
            routeState = { state: 'cancelled', message: '' };
            deps.rebuild();
            deps.renderStops();
            deps.applyTimeline();
            render();
        });
        el('btnParcoursRoutesCacheClear')?.addEventListener('click', () => {
            if (deps.adjustmentsLocked() || routeState.state === 'loading') return;
            showConfirmation(
                t('Oublier les ${n} itinéraires gardés en cache ? Ils seront recalculés par le service en ligne au prochain besoin.', { n: cacheStats?.count || 0 }),
                t('Vider le cache des itinéraires'),
                async () => {
                    let body;
                    try {
                        body = await deps.fetchJson('/api/parcours/routes/cache', { method: 'DELETE' });
                    } catch (error) {
                        showToast(error.message, 'error');
                        return;
                    }
                    // Le cache de la page reste : les itinéraires affichés
                    // survivent, le serveur ne les redemandera qu'au prochain
                    // besoin (rechargement, autre parcours, « Recalculer »).
                    // Le vider ici relancerait aussitôt le téléchargement de
                    // tous les trajets via rebuild() → ensureRoutes().
                    cacheStats = { count: 0, providers: {} };
                    render();
                    showToast(t('${n} itinéraires oubliés.', { n: body?.removed || 0 }), 'success');
                },
                null,
                { danger: true, confirmText: t('Vider') },
            );
        });
        loadCacheStats();
    }

    // Changement de parcours ouvert : toute suite en vol appartient au
    // parcours quitté — le numéro de séquence la tue, son état et son cache
    // ne le suivent pas (deux parcours peuvent partager les clés « place:n »
    // de trajets).
    function reset() {
        routeSeq++;
        routeState = { state: 'idle', message: '' };
        activeLegKeys = new Set();
        routeCache.clear();
    }

    // Reconstruction : les requêtes et effets des trajets se recalculent sur
    // l'ordre courant — connus (durées dans l'horaire, chemins dans le tracé)
    // ou à demander. Le skip exclut les trajets déjà portés par une trace.
    function computeRuns(ordered, overrides, skip) {
        routeRunsNow = config().enabled ? routeRuns(ordered, overrides, { skip }) : [];
        routeEffectsNow = routeEffects(routeRunsNow, routeCache);
        return routeEffectsNow;
    }

    // Action individuelle du panneau d'un trajet : force le calcul de ses
    // seuls tronçons. Refusé pendant une boucle en vol plutôt que de la
    // tuer — le bouton est grisé dans ce cas, la garde couvre la course.
    async function recomputeLeg(key) {
        if (!key || activeLoop) return false;
        return ensure({ force: true, onlyKey: key });
    }

    return {
        config,
        save,
        ensure,
        recomputeLeg,
        render,
        bind,
        reset,
        computeRuns,
        clearRunState: () => {
            routeRunsNow = [];
            routeEffectsNow = emptyEffects();
        },
        runs: () => routeRunsNow,
        effects: () => routeEffectsNow,
        // Points de passage jugés hors des chemins du service (« from>to »
        // → rangs), reliés en ligne droite.
        autoLines: (key) => routeEffectsNow.autoLines?.get(key) || [],
        legActive: (key) => activeLegKeys.has(key),
        revision: () => routeRevision,
        state: () => ({
            state: routeState.state,
            message: routeState.message,
            done: routeState.done || 0,
            total: routeState.total || 0,
        }),
    };
}
