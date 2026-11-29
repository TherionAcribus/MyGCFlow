// DEMARRAGE
// .\virtual\Scripts\activate
// flask --app app.py --debug run

import * as pkg from './index.js';
import { isEvolutionPage, isLifecyclePage, isMainPage, isParcoursPage, isPosesPage } from './app_mode.mjs';

// Import de la couche d'abstraction Bootstrap/Tabler (remplace progressivement M.*)
import {
    initBsTabs,
    initBsModals,
    initBsTooltips,
    initBsDropdowns,
} from './ui_bootstrap.js';

// Configuration de base - URL dynamique pour éviter les URLs en dur
export const CONFIG = {
    BASE_URL: window.location.origin,
    API_BASE: `${window.location.origin}`
};

 // Attend que profiles.js ait instancié window.profileManager. Ce dernier est
 // créé dans le handler DOMContentLoaded de profiles.js, qui s'exécute après
 // celui d'init.js : on ne peut donc pas y compter au moment de l'appel.
 // On résout immédiatement s'il est déjà là, sinon on attend l'événement
 // 'profilemanager:ready' émis par profiles.js (plus de scrutation en boucle).
 function waitForProfileManager(timeoutMs = 3000) {
     return new Promise((resolve, reject) => {
         if (window.profileManager) {
             resolve(window.profileManager);
             return;
         }
         let timer;
         const onReady = () => {
             clearTimeout(timer);
             window.removeEventListener('profilemanager:ready', onReady);
             resolve(window.profileManager);
         };
         window.addEventListener('profilemanager:ready', onReady);
         timer = setTimeout(() => {
             window.removeEventListener('profilemanager:ready', onReady);
             if (window.profileManager) {
                 resolve(window.profileManager);
             } else {
                 reject(new Error('profileManager not available'));
             }
         }, timeoutMs);
     });
 }

document.addEventListener('DOMContentLoaded', async function() {
    // initialisation des elements Bootstrap/Tabler.
    // Les selects (Tom Select) et les datepickers (Tempus Dominus) ne sont PAS
    // initialisés globalement ici : chaque champ est pris en charge par la
    // fonction qui le gère (populateCountryStateSelects, init_ui, etc.), ce qui
    // évite d'instancier des composants sur des champs cachés ou recréés.
    initBsTabs();
    initBsModals();
    initBsTooltips();
    initBsDropdowns();

    // Lancer en parallèle les trois requêtes réseau indépendantes du démarrage :
    // couleurs GC, valeurs par défaut et paramètres utilisateur. Aucune ne dépend
    // d'une donnée locale ; seule l'APPLICATION de leurs résultats a un ordre
    // (imposé plus bas). Les lancer ensemble plutôt qu'en série réduit le
    // time-to-map (elles se recouvrent au lieu de s'additionner).
    const gcColorsPromise = pkg.requetedefaultGcColors();
    const defaultValuesPromise = pkg.getDefaultValues();
    const userSettingsPromise = fetchUserSettings();

    // Pages « cycle de vie » (/evolution, /poses) : leurs données ne viennent
    // pas de la base des trouvailles (bases CSV, logs des caches posées). La
    // page Parcours lit les trouvailles, mais par sa propre API (parcours
    // enregistrés) : pas d'invitation à charger un GPX non plus.
    const lifecyclePage = isLifecyclePage();

    if (lifecyclePage || isParcoursPage()) {
        // Le parcours « première utilisation » (invitation à charger un GPX)
        // est sans objet ici. Le jalon est quand même publié pour les tests
        // et intégrations.
        window.mygcflowFirstUseSettled = true;
        window.dispatchEvent(new CustomEvent('mygcflow:first-use-settled'));
    } else {
        // check la présence d'une BDD et les affiche (fire-and-forget, indépendant).
        // settleFirstUse : appel du démarrage — publie le jalon « première
        // utilisation réglée » une fois /db_status répondu (cf. bdd.js).
        pkg.readBddValues({ settleFirstUse: true });
    }

    // Les valeurs par défaut sont requises pour initialiser la classe "options".
    const optionsValues = await defaultValuesPromise;
    console.log('🚀 [INIT] Valeurs par défaut chargées:', {
        point_mode: optionsValues.point?.mode,
        all_options: optionsValues
    });

    // initialisation de la classe "options"
    pkg.options.init(optionsValues);
    console.log('🚀 [INIT] Options initialisées avec valeurs par défaut:', {
        point_mode: pkg.options.point?.mode,
        all_options: pkg.options
    });

    // Appliquer les paramètres utilisateur : leur requête a été lancée en
    // parallèle ci-dessus, mais leur application doit venir APRÈS options.init()
    // car elle mute pkg.options.options (langue, checkVersion).
    applyUserSettings(await userSettingsPromise);
    console.log('🚀 [INIT] Après applyUserSettings:', {
        point_mode: pkg.options.point?.mode,
        language: pkg.options.options?.language,
        checkVersion: pkg.options.options?.checkVersion
    });

    // Les couleurs GC doivent être prêtes avant tout rendu de points. La requête
    // tourne depuis le début ; on garantit ici seulement qu'elle est terminée
    // avant createMap() et la suite.
    await gcColorsPromise;

    // Initialiser la carte uniquement une fois que les options sont prêtes
    pkg.createMap();

    // check la version
    pkg.checkVersionInit();
    //creation des différentes cartographies
    pkg.addMaps();

    console.log('🚀 [INIT] Avant init_ui():', {
        point_mode: pkg.options.point?.mode
    });

    // mets les valeurs par défaut dans les formulaire
    //(optionsValues);
    pkg.init_ui();
    // Les CSS Overlay par défaut doivent être présents avant le profil : sinon
    // une réponse tardive peut écraser le style du profil dans les textareas.
    await pkg.waitForOverlayCssDefaults?.();

    console.log('🚀 [INIT] Après init_ui() - état du switch:', {
        switch_checked: document.getElementById('switchIconeVectoriel')?.checked,
        point_mode: pkg.options.point?.mode
    });

    // Restaurer le profil de démarrage (dernier profil actif, à défaut le profil
    // par défaut) APRÈS l'initialisation complète de l'interface
    console.log('🚀 [INIT] Interface initialisée, restauration du profil de démarrage...');
    let startupProfileApplied = false;
    try {
        const pm = await waitForProfileManager();
        await pm.restoreStartupProfile();
        startupProfileApplied = !!(pm && pm.currentProfile && pm.currentProfile.uid);
    } catch (e) {
        console.warn('⚠️ [INIT] Restauration du profil de démarrage ignorée:', e?.message || e);
    }

    if (!startupProfileApplied) {
        // affiche la bonne carte
        pkg.selectDefaultCarto();
        // centrer la carte
        pkg.centerMap();
    }

    // Appliquer les préférences utilisateur (centre/zoom) même si un profil a été appliqué
    applyUserMapDefaults();

    // affiche les frames (infos, titre) si elles existent
    // (après le profil de démarrage, pour éviter un "saut" visuel)
    pkg.displayFrames();

    if (isEvolutionPage()) {
        // Liste des bases puis chargement de la dernière ouverte (asynchrone,
        // comme readBdd ; fin signalée par l'événement mygcflow:evolution-loaded).
        pkg.initEvolutionPage();
    } else if (isPosesPage()) {
        // Caches posées tirées des logs importés (asynchrone ; fin signalée
        // par l'événement mygcflow:poses-loaded).
        pkg.initPosesPage?.();
    } else if (isParcoursPage()) {
        // Parcours enregistrés et étapes du dernier ouvert (asynchrone ; fin
        // signalée par l'événement mygcflow:parcours-loaded).
        pkg.initParcoursPage?.();
    } else {
        pkg.readBdd();  // creation du geojson et des metadatas
    }

    // Signal stable pour les intégrations et les tests navigateur : à ce
    // stade les valeurs par défaut, les préférences, l'UI et l'éventuel
    // profil de démarrage ont tous fini de s'appliquer. Sans ce jalon, un test
    // (ou un script d'intégration) peut modifier les champs pendant que le
    // profil les réinitialise encore.
    window.mygcflowReady = true;
    window.dispatchEvent(new CustomEvent('mygcflow:ready'));
    applyEntryLink();
});


// Lien d'entrée venu de la page Statistiques (clic sur une zone d'une
// carte) : « ?at=AAAA-MM-JJ&bbox=ouest,sud,est,nord » ouvre l'aperçu en
// pause à cette date, cadré sur la zone. Les données arrivent après
// mygcflowReady : l'aperçu est tenté jusqu'à ce qu'elles soient là. Les
// paramètres quittent l'adresse aussitôt (un rechargement ne rejoue rien).
const ENTRY_LINK_TIMEOUT_MS = 20000;

function applyEntryLink() {
    const params = new URLSearchParams(window.location.search);
    const at = params.get('at');
    if (!at || !/^\d{4}-\d{2}-\d{2}$/.test(at)) return;
    const box = (params.get('bbox') || '').split(',').map(Number);
    history.replaceState(null, '', window.location.pathname + window.location.hash);
    const [y, m, d] = at.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const started = Date.now();
    const attempt = () => {
        if (pkg.startPausedPreview?.()) {
            // Hors de la plage d'animation de la page, le saut s'arrête à
            // son bord (seekAnimationToDate) : le dire, la date affichée
            // n'est pas celle demandée.
            const range = pkg.getTimelineState?.();
            const outside = Boolean(range && (date < range.start || date > range.end));
            pkg.seekAnimationToDate?.(date);
            if (box.length === 4 && box.every(Number.isFinite)) pkg.fitMapView?.(box);
            if (outside) {
                pkg.showToast?.(pkg.t("Cette date sort de la plage de l'animation : la carte s'arrête à son bord. Élargissez les dates dans l'onglet Animation pour la voir."), 'info');
            }
            window.mygcflowEntryLink = { at, applied: true, outside };
            return;
        }
        if (Date.now() - started > ENTRY_LINK_TIMEOUT_MS) {
            window.mygcflowEntryLink = { at, applied: false };
            return;
        }
        setTimeout(attempt, 250);
    };
    attempt();
}


// Applique centre/zoom depuis les préférences utilisateur (settings).
// Logique effective centralisée dans pkg.applyMapDefaults (mapgl.js), partagée
// avec centerMap() ; ici sans repli, puisqu'un repli (profil ou centre France)
// a déjà pu être appliqué avant cet appel.
function applyUserMapDefaults() {
    try {
        if (!window.userSettings || !pkg.getMap || !pkg.getMap()) return;
        const applied = pkg.applyMapDefaults(null, undefined);
        if (applied) {
            console.log('[INIT] Carte centrée selon préférences utilisateur', {
                center: window.userSettings.map_default_center,
                zoom: window.userSettings.map_default_zoom
            });
        }
    } catch(e) {
        console.warn('[INIT] applyUserMapDefaults error:', e);
    }
}

// recupération des options par défaut et les stocke dans sessionStorage dans la variable optionsValues
export function getDefaultValues() {
    return requeteDefaultValues().then(optionsValues => {
        localStorage.setItem('optionsValues', JSON.stringify(optionsValues));
        return optionsValues;
    });
}

// Récupère les paramètres utilisateur depuis le serveur (sans les appliquer).
// Séparé de l'application pour pouvoir lancer la requête tôt, en parallèle des
// autres fetchs de démarrage, tout en n'appliquant les valeurs qu'une fois la
// classe options initialisée. Renvoie l'objet paramètres, ou null en cas
// d'échec (le démarrage se poursuit alors avec les valeurs par défaut).
async function fetchUserSettings() {
    try {
        console.log('📥 [USER_SETTINGS] Chargement des paramètres utilisateur...');
        const response = await fetch(`${CONFIG.BASE_URL}/api/settings`);
        if (!response.ok) {
            throw new Error(`Erreur HTTP ${response.status}`);
        }
        const userSettings = await response.json();
        console.log('📥 [USER_SETTINGS] Paramètres utilisateur chargés:', userSettings);
        // Exposé tôt : applyUserMapDefaults() lit window.userSettings plus tard.
        try {
            window.userSettings = userSettings;
        } catch(_) {}
        return userSettings;
    } catch (error) {
        console.warn('📥 [USER_SETTINGS] Impossible de charger les paramètres utilisateur:', error.message);
        console.log('📥 [USER_SETTINGS] Utilisation des paramètres par défaut');
        return null;
    }
}

// Applique les paramètres utilisateur aux options locales. Doit être appelée
// APRÈS pkg.options.init() : elle mute pkg.options.options.
function applyUserSettings(userSettings) {
    if (!userSettings) return;

    if (userSettings.language) {
        pkg.options.options.language = userSettings.language;
        console.log('📥 [USER_SETTINGS] Langue appliquée:', userSettings.language);
        document.cookie = `mygcflow_lang=${userSettings.language}; path=/; max-age=31536000; samesite=Lax`;
        // Sauvegarder dans localStorage pour cohérence
        localStorage.setItem('selectedLanguage', userSettings.language);
    }

    if (typeof userSettings.check_updates === 'boolean') {
        pkg.options.options.checkVersion = userSettings.check_updates;
        console.log('📥 [USER_SETTINGS] Option checkVersion appliquée:', userSettings.check_updates);
    }

    // Format de date : les datepickers sont initialisés dès DOMContentLoaded,
    // avant cette réponse serveur. Une préférence explicite (« eu »/« us »)
    // différente du défaut « auto » suppose donc un re-formatage immédiat.
    // Les dates affichées sont capturées AVANT le changement : sous un format
    // ambigu (« 05/09/2026 »), les relire après coup changerait leur valeur.
    if (userSettings.date_format) {
        const previousFormat = pkg.getDateFormatPref?.();
        const snapshot = pkg.snapshotPickerDates?.();
        pkg.options.options.dateFormat = userSettings.date_format;
        if (previousFormat && previousFormat !== pkg.getDateFormatPref()) {
            try {
                pkg.refreshDateFormatDisplays?.(snapshot);
            } catch (e) {
                console.warn('📥 [USER_SETTINGS] Reformatage des dates ignoré:', e?.message || e);
            }
        }
        console.log('📥 [USER_SETTINGS] Format de date appliqué:', userSettings.date_format);
    }

    // Modèle de la ligne d'infos du mode principal : préférence globale relue
    // ici, à coup sûr (les préférences arrivent après l'évaluation des
    // modules), puis reflétée dans le champ de l'onglet Infos.
    if (isMainPage() && 'infos_template' in userSettings) {
        pkg.setMainInfosTemplate?.(userSettings.infos_template);
        const inp = document.getElementById('inputInfosTemplate');
        if (inp) inp.value = pkg.mainInfosTemplateText?.() ?? '';
    }

    // Panneaux de statistiques : préférence globale, commune aux deux modes
    // (le rendu filtre les métriques étrangères au mode courant).
    if (userSettings.stats) {
        try {
            pkg.applyStatsSettings?.(userSettings.stats);
            pkg.renderStatsTab?.();
        } catch (e) {
            console.warn('📥 [USER_SETTINGS] Panneaux de stats ignorés:', e?.message || e);
        }
    }

    // Images posées sur la carte : préférence globale, une liste pour les
    // deux modes (images_panels.js).
    if (userSettings.images) {
        try {
            pkg.applyImagesSettings?.(userSettings.images);
            pkg.renderImagesTab?.();
        } catch (e) {
            console.warn('📥 [USER_SETTINGS] Images ignorées:', e?.message || e);
        }
    }

    // Le thème a déjà été appliqué depuis le miroir localStorage par le script
    // anti-FOUC ; ici on réaligne sur la préférence serveur, qui fait référence.
    try {
        pkg.syncThemeFromSettings(userSettings);
    } catch (e) {
        console.warn('📥 [USER_SETTINGS] Synchronisation du thème ignorée:', e?.message || e);
    }

    console.log('📥 [USER_SETTINGS] État après application:', {
        language: pkg.options.options.language,
        checkVersion: pkg.options.options.checkVersion,
        point_mode: pkg.options.point?.mode  // Vérifier si les points sont affectés
    });
}

// fait la requête pour récupere les options par défaut
async function requeteDefaultValues(){
    try {
        const response = await fetch(`${CONFIG.BASE_URL}/static/json/defaultValues.json`);
        if (!response.ok) {
            const errorMsg = `Erreur réseau (${response.status}): ${response.statusText}`;
            console.error(errorMsg);
            throw new Error(errorMsg);
        }
        const data = await response.json();
        return data;
    } catch (error) {
        console.error('Erreur lors du chargement des valeurs par défaut:', error);
        // Retourner des valeurs par défaut en cas d'erreur
        return {
            // Mêmes clés que static/json/defaultValues.json : center/zoom y sont
            // nommés default_center/default_zoom et le centre suit la convention
            // [longitude, latitude] de toute l'app.
            map: { default: 'OSM', default_center: [2.2137, 46.2276], default_zoom: 6 },
            point: { size: 8, color: '#ff0000' },
            animation: { rhythmMode: 'rate', daysPerSecond: 20, totalDurationSeconds: 60, timePerDay: 50, cameraFollow: false, cameraDynamism: 2, cameraReturnHome: true, cameraPreferHome: false, extraEndSeconds: 0 },
            infos: { show: true },
            flash: { show: false },
            date: { format: 'yyyy-mm-dd' },
            record: { numberOfDigits: 4 }
        };
    }
}
