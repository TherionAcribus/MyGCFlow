// Mode Évolution (page /evolution) : bases de caches importées depuis des
// exports CSV, filtres Pays / Région / Type / Taille / D / T / Département,
// et chronologie consultée par le moteur d'animation (mapgl.js) à chaque
// jour animé.
//
// La base ouverte arrive en colonnes (voir evolution_store.load_payload) et
// reste en tableaux typés (evolution_timeline.mjs). Les caches sélectionnées
// deviennent des features OpenLayers ajoutées UNE fois à la carte : leur
// apparition et leur disparition sont calculées par le style WebGL, jamais par
// des ajouts ou retraits de features (voir evolution_style.mjs).

import * as pkg from './index.js';
import { CONFIG } from './init.js';
import { t } from './notifications.js';
import { getBsModal, showBsModal, hideBsModal } from './ui_bootstrap.js';
import { saveSettingsPatch } from './settings_api.mjs';
import { isEvolutionPage } from './app_mode.mjs';
import { registerLifecycleEngine } from './lifecycle_engine.mjs';
import { EVOLUTION_INFO_TAGS } from './infos_template.mjs';
import { isAudioFile } from './music_track.mjs';
import { isImageFile } from './images_model.mjs';
import { staggerDelayMs } from './flash_impulse.mjs';
import { inclusiveDayCount } from './video_timing.mjs';
import { fileStem, suggestedImportTarget, unmatchedFilenames } from './evolution_import_target.mjs';
import {
    beginEvolution,
    buildCountryRegionTree,
    buildEvolutionBase,
    buildRegionCountyTree,
    buildTimeline,
    counterAt,
    counterMaxFor,
    createEvolutionClock,
    dateOfDayIndex,
    dayIndexOf,
    endEvolution,
    eventsInRange,
    evolutionFrameVariables,
    filterRows,
    lonLatExtentOf,
    maxEventsInWindow,
    setUndatedArchivedDelay,
    dayNumberToDate,
    stepEvolution,
    UNDATED_VISIBLE_DAYS,
    undatedArchiveMode,
} from './evolution_timeline.mjs';
import { EVO_NEVER_DAY } from './evolution_style.mjs';
import { evolutionMeanActiveAge } from './stats_model.mjs';

// Au-delà, le fichier n'est vraisemblablement pas un export de caches (même
// borne que le serveur, blueprints/evolution.py).
const MAX_CSV_BYTES = 500 * 1024 * 1024;
// Au-delà, la carte reste fluide mais la mémoire du navigateur devient
// sensible (~1 Ko par cache affichée) : l'utilisateur est prévenu.
const LARGE_SELECTION = 300000;
const TASK_POLL_MS = 400;

let datasets = [];
let current = null;          // base ouverte (entrée de la liste)
let base = null;             // colonnes de la base ouverte (buildEvolutionBase)
let timeline = null;         // chronologie de la sélection (buildTimeline)
let rows = new Int32Array(0); // lignes de la base retenues par le filtre
let olFeatures = [];         // features de la sélection, dans l'ordre de timeline
// Features par ligne de la base, créées une fois et réutilisées d'un filtre à
// l'autre : toutes leurs propriétés sont constantes par cache (seul
// archivedDay des archivées sans date bouge, mis à jour dans applySelection).
// À 100 000 caches, reconstruire coûte ~400 ms par filtre ; indexer ne coûte
// que quelques ms. Réinitialisé à chaque (re)chargement de la base : un
// nouvel import peut changer les valeurs d'une ligne.
let featurePool = [];
let endDay = 0;              // dernier jour de l'animation en cours
let staggerOn = false;
let pendingSelection = null; // filtre modifié pendant une animation
let pendingReload = null;    // { id, fit } : base à (re)charger après l'animation
let pendingTimer = null;     // attente de la fin d'un enregistrement
let largeWarnedFor = null;   // base déjà signalée comme « grosse sélection »
let importing = false;
let loadSeq = 0;             // seul le dernier chargement demandé s'applique
let dataRevision = 0;        // +1 à chaque sélection/base : mémos des stats
let nameModalMode = 'create';
let targetChoicePending = false; // modale « Où importer ces exports ? » ouverte
let importedFilenames = [];  // exports déjà reçus par la base ouverte (historique)
let popupSeq = 0;
const clock = createEvolutionClock();
// Modèle de la ligne d'infos : texte libre avec balises {date}, {actives},
// {placees}, {archivees}, {total} remplacées par les valeurs courantes.
// Préférence globale persistée (evolution_infos_template de settings.json) ;
// une chaîne vide masque la ligne.
let infosTemplate = normalizeInfosTemplate(window.userSettings?.evolution_infos_template);
// Dernières stats de sélection poussées au moteur avec les métadonnées :
// repousser la méta les reprend telles quelles.
let datasetScope = { selected: 0, total: 0 };

// Borne le modèle à la taille du champ de saisie (200 caractères, comme le
// maxlength de inputInfosTemplate et la coercion côté serveur). Pas de trim :
// l'utilisateur peut vouloir des espaces ; une seule ligne — les sauts de
// ligne deviennent des espaces. Vide autorisé (masque la ligne).
function normalizeInfosTemplate(value) {
    return String(value ?? '').replace(/\r\n|[\r\n]/g, ' ').slice(0, 200);
}

// Modèle courant de la ligne d'infos, lu par frames.js, mapgl.js et
// overlay_canvas.js.
export function evolutionInfosTemplate() {
    return infosTemplate;
}

// --- Démarrage ------------------------------------------------------------------

export async function initEvolutionPage() {
    if (!isEvolutionPage()) return;
    bindControls();
    setupCsvDragAndDrop();
    // Sort des « archivées sans date » : préférence globale relue avant le
    // chargement de la base, dont readFilterSelection dépend.
    const undatedSel = el('selectUndatedArchived');
    if (undatedSel) {
        const mode = window.userSettings?.evolution_undated_archives;
        undatedSel.value = undatedArchiveMode(mode);
    }
    // Lien d'entrée « ?dataset=<id> » (zone d'une carte Statistiques) : ce
    // jeu plutôt que le dernier mémorisé — loadDataset le mémorise ensuite
    // comme un choix manuel. Lu avant applyEntryLink qui purge l'adresse.
    const wanted = Number(new URLSearchParams(window.location.search).get('dataset')) || null;
    const preferred = wanted || Number(window.userSettings?.evolution_dataset_id) || null;
    // Les préférences arrivent après l'évaluation du module : le modèle de la
    // ligne d'infos est (re)lu ici, à coup sûr, puis reflété dans le champ.
    infosTemplate = normalizeInfosTemplate(window.userSettings?.evolution_infos_template);
    const inp = document.getElementById('inputInfosTemplate');
    if (inp) inp.value = infosTemplate;
    // displayFrames() a tourné pendant que le modèle valait encore '' :
    // la visibilité de la cartouche (vide = masquée) doit être recalculée.
    pkg.syncOverlayVisibility?.();
    // Au démarrage, le cadrage enregistré est respecté si la zone y est visible.
    await refreshDatasets({ selectId: preferred, fit: 'if-outside' });
}

function el(id) {
    return document.getElementById(id);
}

function bindControls() {
    el('selectEvolutionDataset')?.addEventListener('change', (e) => {
        const id = Number(e.target.value);
        if (id) loadDataset(id, { fit: 'always' });
    });
    el('btnEvolutionCreate')?.addEventListener('click', () => openNameModal('create'));
    el('btnEvolutionRename')?.addEventListener('click', () => openNameModal('rename'));
    el('btnEvolutionExport')?.addEventListener('show.bs.dropdown', refreshExportMenu);
    el('btnEvolutionExportCsv')?.addEventListener('click', exportCurrentDataset);
    el('btnEvolutionExportGpxActive')?.addEventListener('click', () => exportSelectionGpx(false));
    el('btnEvolutionExportGpxAll')?.addEventListener('click', () => exportSelectionGpx(true));
    el('btnEvolutionDelete')?.addEventListener('click', openDeleteModal);
    el('btnEvolutionNameConfirm')?.addEventListener('click', confirmNameModal);
    el('inputEvolutionName')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); confirmNameModal(); }
    });
    el('btnEvolutionDeleteConfirm')?.addEventListener('click', confirmDelete);

    const input = el('evolutionCsvInput');
    const csvBtn = el('evolutionCsvBtn');
    const csvName = el('evolutionCsvName');
    // Input fichier stylé : le bouton « Parcourir… » ouvre le sélecteur natif
    // (input masqué) et la zone adjacente affiche le nom du fichier, ou le
    // nombre quand plusieurs exports sont choisis en une fois.
    csvBtn?.addEventListener('click', () => input?.click());
    // Enregistré AVANT le listener d'import : celui-ci vide input.value dans
    // le même événement (re-sélection possible), un listener ajouté après
    // lirait déjà une liste de fichiers vide.
    input?.addEventListener('change', () => {
        if (!csvName) return;
        const n = input.files?.length || 0;
        csvName.textContent = n === 0 ? t('Aucun fichier sélectionné')
            : n === 1 ? input.files[0].name
            : t('${n} fichiers sélectionnés', { n });
    });
    input?.addEventListener('change', () => {
        const files = Array.from(input.files || []);
        input.value = '';
        handleCsvFiles(files);
    });
    el('btnEvolutionEmptyStateImport')?.addEventListener('click', () => input?.click());

    // Sort des « archivées sans date » : préférence globale persistée,
    // appliquée comme un changement de filtre (reportée à la fin d'une
    // animation en cours par evolutionApplySelection).
    el('selectUndatedArchived')?.addEventListener('change', (e) => {
        try { saveSettingsPatch({ evolution_undated_archives: e.target.value }); } catch (_) {}
        evolutionApplySelection();
    });
}

// --- Liste des bases ----------------------------------------------------------------

// fit : cadrage de la carte sur la base chargée ('always', 'if-outside' ou null).
// deferIfRunning : voir loadDataset.
async function refreshDatasets({ selectId = null, fit = 'always', deferIfRunning = false } = {}) {
    let payload;
    try {
        payload = await fetchJson(`${CONFIG.BASE_URL}/api/evolution/datasets`);
    } catch (e) {
        console.error('[EVOLUTION] Liste des bases indisponible:', e);
        pkg.showToast(t('Impossible de lire la liste des bases'), 'error', t('Erreur'));
        pkg.updateDataAvailabilityUI?.({ dataResolved: true });
        return;
    }
    datasets = Array.isArray(payload.datasets) ? payload.datasets : [];
    const chosen = datasets.find((d) => d.id === selectId) || datasets[0] || null;
    renderDatasetSelect(chosen?.id ?? null);

    // Import lancé avant un rechargement de la page : on en reprend le suivi.
    if (payload.import_task_id && !importing) followRunningImport(payload.import_task_id, chosen?.id ?? null);

    if (chosen) {
        await loadDataset(chosen.id, { fit, deferIfRunning });
    } else {
        clearDataset();
    }
}

function renderDatasetSelect(selectedId) {
    const select = el('selectEvolutionDataset');
    if (select) {
        select.innerHTML = '';
        for (const d of datasets) {
            const opt = document.createElement('option');
            opt.value = String(d.id);
            opt.textContent = t('${name} (${n} caches)', {
                name: d.name,
                n: formatNumber(d.stats?.total ?? 0),
            });
            opt.selected = d.id === selectedId;
            select.appendChild(opt);
        }
        select.disabled = datasets.length === 0;
    }
    const hasDataset = datasets.length > 0;
    const noDataset = el('evolutionNoDataset');
    if (noDataset) noDataset.hidden = hasDataset;
    for (const id of ['btnEvolutionRename', 'btnEvolutionExport', 'btnEvolutionDelete']) {
        const btn = el(id);
        if (btn) btn.disabled = !hasDataset;
    }
}

// --- Chargement d'une base ------------------------------------------------------------

// deferIfRunning : pendant une animation, le chargement est reporté à sa fin
// au lieu d'être refusé. Pour les chargements que l'utilisateur n'a pas
// demandés à cet instant (import terminé, base créée) : sans cela, la carte
// garderait l'ancienne version de la base jusqu'à une nouvelle sélection.
async function loadDataset(id, { fit = null, deferIfRunning = false } = {}) {
    if (clock.running) {
        renderDatasetSelect(current?.id ?? null);
        if (deferIfRunning) {
            pendingReload = { id, fit };
            pkg.showToast(t("La base sera affichée à la fin de l'animation."), 'info', t('Base de caches'));
        } else {
            pkg.showToast(t("Arrêtez l'animation avant de changer de base."), 'warning', t('Attention'));
        }
        return;
    }
    // Un chargement plus récent remplace celui qui attendait la fin de
    // l'animation (ex. base choisie pendant la fin d'un enregistrement).
    pendingReload = null;
    const seq = ++loadSeq;
    if (current?.id !== id) importedFilenames = [];
    // La liste montre la base choisie pendant son chargement (un chargement
    // reporté à la fin de l'animation n'est pas non plus passé par elle) ;
    // `current` — la base dont les données sont affichées — n'est mis à jour
    // qu'au succès, sinon un chargement en échec laisserait la liste et les
    // statistiques désigner une base que la carte n'affiche pas.
    if (el('selectEvolutionDataset')?.value !== String(id)) renderDatasetSelect(id);
    let toast = null;
    try { toast = pkg.showLoadingToast(t('Chargement de la base...'), t('Chargement')); } catch (_) {}
    try {
        const payload = await fetchJson(`${CONFIG.BASE_URL}/api/evolution/datasets/${id}/data`);
        if (seq !== loadSeq) return;
        base = buildEvolutionBase(payload);
        featurePool = [];
        current = datasets.find((d) => d.id === id) || null;
        renderStats();
        pkg.setCountryStateTree?.(buildCountryRegionTree(base));
        // Départements proposés = ceux des régions retenues : l'arbre
        // région -> départements vient des données, comme Pays -> Région.
        pkg.setEvolutionFilterOptions?.({
            countiesByRegion: buildRegionCountyTree(base),
            types: base.types,
            sizes: base.sizes,
            difficulties: base.difficulties,
            terrains: base.terrains,
        });
        // Restauration de la sélection persistée de la page (une fois par
        // chargement, options désormais peuplées) — avant le premier filtrage,
        // qui lit alors les valeurs restaurées.
        pkg.restoreLifecycleFilterSelection?.();
        applySelection(readFilterSelection(), { resetDates: true });
        if (fit) pkg.fitMapView?.(selectionExtent(), { onlyIfOutside: fit === 'if-outside' });
        try { await saveSettingsPatch({ evolution_dataset_id: id }); } catch (_) {}
        if (window.userSettings) window.userSettings.evolution_dataset_id = id;
        loadImportHistory(id);
    } catch (e) {
        if (seq !== loadSeq) return;
        console.error('[EVOLUTION] Chargement de la base impossible:', e);
        // La base affichée n'a pas changé : la liste la désigne à nouveau
        // plutôt que celle dont le chargement vient d'échouer.
        renderDatasetSelect(current?.id ?? null);
        pkg.showToast(t('Impossible de charger la base : ${message}', { message: e.message }), 'error', t('Erreur'));
    } finally {
        try { if (toast) pkg.hideToast(toast); } catch (_) {}
        if (seq === loadSeq) signalLoaded();
    }
}

// Jalon pour les tests navigateur et les intégrations : la base demandée est
// affichée (ou il n'y en a aucune).
function signalLoaded() {
    window.mygcflowEvolutionLoaded = true;
    window.dispatchEvent(new CustomEvent('mygcflow:evolution-loaded', {
        detail: { datasetId: current?.id ?? null, selected: timeline?.count ?? 0 },
    }));
}

function clearDataset() {
    ++loadSeq;
    current = null;
    base = null;
    timeline = null;
    rows = new Int32Array(0);
    olFeatures = [];
    featurePool = [];
    pkg.setCountryStateTree?.({});
    pkg.setEvolutionFilterOptions?.(null);
    datasetScope = { selected: 0, total: 0 };
    pkg.setExternalDatasetState?.({}, datasetScope);
    pkg.setEvolutionFeatures?.([]);
    renderStats();
    renderImportHistory([]);
    pkg.updateDataAvailabilityUI?.({ dataResolved: true });
    signalLoaded();
}

// Sélection lue sur les champs de filtre : null quand le critère n'a aucune
// option (champ absent ou liste vide — ex. base sans département), pour ne
// rien filtrer ; [] ou liste = valeurs à garder (vide = neutre).
function readFilterSelection() {
    const read = (id) => {
        const select = el(id);
        if (!select) return null;
        const options = Array.from(select.options).filter((o) => !o.disabled && o.value !== '');
        if (options.length === 0) return null;
        return options.filter((o) => o.selected).map((o) => o.value);
    };
    return {
        countries: read('selectCountry'),
        regions: read('selectState'),
        types: read('selectType'),
        sizes: read('selectContainer'),
        difficulties: read('selectDifficulty'),
        terrains: read('selectTerrain'),
        counties: read('selectCounty'),
        // Recherche texte (code ou nom) : pas un select — lue telle quelle,
        // absente du filtrage quand elle est vide.
        search: (el('inputFilterSearch')?.value || '').trim(),
        // Sort des « archivées sans date » (filterRows) : 'hide' les exclut,
        // 'keep' les garde jusqu'à la fin, 'expire' les fait disparaître
        // quelques jours après leur apparition.
        undatedMode: el('selectUndatedArchived')?.value || 'hide',
    };
}

// Appelé par ui.js à chaque changement de filtre.
export function evolutionApplySelection() {
    if (!base) return;
    const selection = readFilterSelection();
    if (clock.running) {
        // Changer les points en pleine animation fausserait la chronologie :
        // le filtre s'appliquera à l'arrêt.
        pendingSelection = selection;
        pkg.showToast(t("Le filtre s'appliquera à la fin de l'animation."), 'info', t('Filtres'));
        return;
    }
    applySelection(selection);
}

function applySelection(selection, { resetDates = false } = {}) {
    if (!base) return;
    // En mode « expire », les archivées sans date disparaissent quelques
    // jours après leur placement (UNDATED_VISIBLE_DAYS) ; les autres modes
    // les laissent persistantes.
    setUndatedArchivedDelay(base, selection.undatedMode === 'expire' ? UNDATED_VISIBLE_DAYS : NaN);
    // archivedDay vient de changer pour les archivées sans date : les features
    // du pool qui les portent suivent la mutation (peu de lignes en pratique).
    for (const i of base.undatedRows || []) {
        featurePool[i]?.set('archivedDay', base.archived[i], true);
        // L'année d'archivage comptée par Stats suit le même jour.
        featurePool[i]?.set('archived_year', base.archived[i] === EVO_NEVER_DAY ? null
            : dayNumberToDate(base.originDay + base.archived[i]).getFullYear(), true);
    }
    rows = filterRows(base, selection);
    timeline = buildTimeline(base, rows);
    olFeatures = buildFeatures(rows);
    dataRevision += 1;

    // Les archivées sans date masquées ne font pas partie du jeu affiché :
    // le « total » du compteur de sélection les exclut aussi, sinon la badge
    // suggérerait un filtre actif permanent.
    const undatedHidden = selection.undatedMode !== 'keep' && selection.undatedMode !== 'expire';
    datasetScope = {
        selected: rows.length,
        total: undatedHidden ? base.count - (base.undatedRows?.length || 0) : base.count,
    };
    pkg.setExternalDatasetState(buildMeta(), datasetScope);
    if (resetDates) pkg.setPickerDates?.(pkg.metadata);
    pkg.updateAnimationMenuAfterReadBdd?.(pkg.metadata);
    pkg.setEvolutionFeatures(olFeatures);
    // Chronologie reconstruite : les panneaux Stats recomptent leur état.
    pkg.refreshStatsPanels?.();
    pkg.refreshTimelineBar?.();

    // Une fois par base : le répéter à chaque changement de filtre lasse sans
    // rien apprendre de plus.
    if (rows.length > LARGE_SELECTION && largeWarnedFor !== current?.id) {
        largeWarnedFor = current?.id ?? null;
        pkg.showToast(
            t('${n} caches affichées : la carte peut devenir lente. Filtrez par pays ou région pour alléger.', { n: formatNumber(rows.length) }),
            'warning', t('Grosse sélection'), 8000);
    }
}

// Étendue [ouest, sud, est, nord] des caches sélectionnées, null si aucune.
function selectionExtent() {
    return base ? lonLatExtentOf(base, rows) : null;
}

// Feature de la ligne i, créée à la première sélection puis réutilisée.
function featureForRow(i) {
    let feature = featurePool[i];
    if (feature) return feature;
    const lon = base.lon[i];
    const lat = base.lat[i];
    feature = new ol.Feature({
        geometry: new ol.geom.Point(ol.proj.fromLonLat([lon, lat])),
        cache_type: base.types[base.type[i]] || '',
        // Catégories comptées par les panneaux Stats (noms de propriétés
        // alignés sur le mode principal ; libellés internés des tables).
        container: base.sizes[base.size[i]] || '',
        difficulty: base.difficulties[base.difficulty[i]] || '',
        terrain: base.terrains[base.terrain[i]] || '',
        country: base.countries[base.country[i]] || '',
        state: base.regions[base.region[i]] || '',
        county: base.counties[base.county[i]] || '',
        // Poseur et années de pose/archivage : comptés par les panneaux Stats
        // (métriques owner, pose_year, archive_year). L'année d'archivage est
        // null tant que la cache ne disparaît pas ; en mode « expire » elle
        // suit le jour de disparition attribué aux archivées sans date, mis
        // à jour avec archivedDay dans applySelection.
        owner: base.owners[base.owner[i]] || '',
        placed_year: dayNumberToDate(base.originDay + base.placed[i]).getFullYear(),
        archived_year: base.archived[i] === EVO_NEVER_DAY ? null
            : dayNumberToDate(base.originDay + base.archived[i]).getFullYear(),
        placedDay: base.placed[i],
        archivedDay: base.archived[i],
        // Décalage de la vague du flash impulsion, fixe par position.
        stagger: staggerDelayMs(lon, lat),
        row: i,
    });
    featurePool[i] = feature;
    return feature;
}

function buildFeatures(rows) {
    const features = new Array(rows.length);
    for (let k = 0; k < rows.length; k++) {
        features[k] = featureForRow(rows[k]);
    }
    return features;
}

// Métadonnées de la sélection, au format attendu par l'interface (bdd.js) :
// période = premier placement -> date de l'export le plus récent (les events
// futurs restent hors de l'animation tant que la fin n'est pas repoussée).
function buildMeta() {
    if (!timeline || timeline.count === 0) {
        return {
            startDate: null, endDate: null, deltaDays: null, numberOfCaches: 0,
            counterMaxes: { active: 0, placed: 0, archived: 0 },
            tagMaxes: { actives: 0, placees: 0, archivees: 0 },
        };
    }
    const start = dateOfDayIndex(base, timeline.firstDay);
    let end = base.meta?.snapshotDate ? pkg.parseLocalDate(base.meta.snapshotDate) : null;
    if (!(end instanceof Date) || end < start) end = dateOfDayIndex(base, timeline.lastDay);
    const meta = {
        startDate: pkg.formatDateIso(start),
        endDate: pkg.formatDateIso(end),
        deltaDays: inclusiveDayCount(start, end),
        numberOfCaches: timeline.count,
        // Réserve de largeur de la ligne d'infos (frames.js / overlay_canvas.js) :
        // une valeur maximale par balise numérique du modèle.
        counterMaxes: {
            active: counterMaxFor(timeline, 'active'),
            placed: counterMaxFor(timeline, 'placed'),
            archived: counterMaxFor(timeline, 'archived'),
        },
    };
    // Mêmes maxima, indexés par balise de la ligne d'infos (frames.js).
    meta.tagMaxes = {
        actives: meta.counterMaxes.active,
        placees: meta.counterMaxes.placed,
        archivees: meta.counterMaxes.archived,
        pic: timeline.peakActive || 0,
        // Âge moyen le plus large à venir : la réserve balaye la chronologie
        // (quelques milliers de jours, deux lectures chacun).
        age_moyen: widestMeanAgeText(),
    };
    return meta;
}

// --- Interface avec le moteur d'animation (mapgl.js) -------------------------------------

// Id du jeu ouvert, ou null (rapport de rattachement de l'onglet Zones).
export function evolutionDatasetId() {
    return current?.id ?? null;
}

// Id du jeu dont les caches sont affichés (charge utile servie par /data), à
// distinguer de `current` — la base choisie dans la liste — qui peut en
// différer transitoirement (pendant un chargement, ou après un import raté
// avant correction). La popup et l'export GPX opèrent sur les caches affichés :
// ils doivent interroger ce jeu-là, pas forcément celui de la liste.
function displayedDatasetId() {
    return base?.dataset?.id ?? null;
}

export function evolutionHasData() {
    return !!(timeline && timeline.count > 0);
}

// Champ « Ligne d'informations » de l'onglet Infos (ui.js). Hors animation,
// l'état au repos est réaffiché avec le nouveau modèle ; pendant l'animation
// le prochain rendu l'applique — rien d'autre à faire.
export function setEvolutionInfosTemplate(value) {
    const next = normalizeInfosTemplate(value);
    if (next === infosTemplate) return;
    infosTemplate = next;
    // Le modèle pilote le contenu, la réserve de largeur et la visibilité de
    // la cartouche (vide = ligne masquée).
    pkg.updateInfosReserve?.();
    pkg.invalidateOverlayCache?.();
    pkg.syncOverlayVisibility?.();
    if (!clock.running) pkg.showEvolutionRestState?.();
}

// Début d'animation : retourne les trois compteurs juste avant la date de
// début (actives présentes et cumuls placées/archivées), sources des balises
// de la ligne d'infos.
export function evolutionBegin(startDate, endDate, at, stagger) {
    if (!base || !timeline) return { actives: 0, placees: 0, archivees: 0 };
    const startDay = dayIndexOf(base, startDate);
    endDay = dayIndexOf(base, endDate instanceof Date ? endDate : restEndDate());
    staggerOn = !!stagger;
    beginEvolution(clock, startDay, at);
    return {
        actives: counterAt(timeline, startDay - 1, 'active'),
        placees: counterAt(timeline, startDay - 1, 'placed'),
        archivees: counterAt(timeline, startDay - 1, 'archived'),
    };
}

// Jours `dates` affichés : caches apparues et disparues, et valeurs des trois
// compteurs à la fin du dernier jour.
export function evolutionStep(dates, at) {
    if (!base || !timeline || !dates || dates.length === 0) return null;
    const first = dayIndexOf(base, dates[0]);
    const last = dayIndexOf(base, dates[dates.length - 1]);
    const ev = eventsInRange(timeline, first, last);
    stepEvolution(clock, last, at, last >= endDay);
    return {
        placed: pickFeatures(ev.placed),
        archived: pickFeatures(ev.archived),
        values: {
            actives: counterAt(timeline, last, 'active'),
            placees: counterAt(timeline, last, 'placed'),
            archivees: counterAt(timeline, last, 'archived'),
        },
    };
}

function pickFeatures(indices) {
    const out = new Array(indices.length);
    for (let i = 0; i < indices.length; i++) out[i] = olFeatures[indices[i]];
    return out;
}

export function evolutionFrameVars(now, msPerDay) {
    return evolutionFrameVariables(clock, { now, msPerDay, stagger: staggerOn });
}

export function evolutionEnd() {
    endEvolution(clock);
    applyPendingChanges();
}

// Vue de l'index pour les panneaux Stats : la chronologie et les features
// (dans l'ordre de `rows`, celui des index d'événements), l'offset epoch des
// dates de points, la révision de la sélection (mémos) et le jour de repos.
export function evolutionStatsIndex() {
    if (!base || !timeline) return null;
    return {
        timeline,
        features: olFeatures,
        originDay: base.originDay,
        revision: dataRevision,
        restDay: dayIndexOf(base, restEndDate()),
        dayOf: (date) => dayIndexOf(base, date),
    };
}

// Table des caches de la sélection pour la couche de zones (zone_layer.js),
// au format des tables de chart_sources.mjs : jour de pose et fin d'activité
// en numéros de jour absolus, zones, type, D/T. Mémorisée par révision de la
// sélection ; `restDay` : jour du repos (fin de l'animation).
let zoneTableMemo = null;
const ZONE_COLUMNS = [['zone_country', 'zone_countries'], ['zone_region', 'zone_regions'],
    ['zone_subregion', 'zone_subregions']];
export function evolutionZoneTable() {
    if (!base || !timeline) return null;
    const restDate = restEndDate();
    const restDay = restDate ? base.originDay + dayIndexOf(base, restDate) : null;
    if (zoneTableMemo?.revision === dataRevision) return { ...zoneTableMemo, restDay };
    const n = rows.length;
    const table = {
        source: 'evolution', n, undated: 0,
        day: new Int32Array(n), endDay: new Float64Array(n),
        cache_type: new Int32Array(n), difficulty: new Float64Array(n), terrain: new Float64Array(n),
        lat: new Float64Array(n), lon: new Float64Array(n),
        code: new Array(n), dicts: { cache_type: base.types }, extent: null,
    };
    const rating = (list) => list.map((label) => (label === '' ? NaN : Number(label)));
    const difficulties = rating(base.difficulties);
    const terrains = rating(base.terrains);
    for (const [name, labels] of ZONE_COLUMNS) {
        table[name] = new Int32Array(n);
        table.dicts[name] = base[labels];
    }
    let first = Infinity;
    let last = -Infinity;
    for (let k = 0; k < n; k++) {
        const i = rows[k];
        const day = base.originDay + base.placed[i];
        table.day[k] = day;
        const end = base.archived[i] >= EVO_NEVER_DAY ? NaN : base.originDay + base.archived[i];
        table.endDay[k] = end;
        if (day < first) first = day;
        if (day > last) last = day;
        if (end > last) last = end;
        table.cache_type[k] = base.type[i];
        table.difficulty[k] = difficulties[base.difficulty[i]] ?? NaN;
        table.terrain[k] = terrains[base.terrain[i]] ?? NaN;
        table.code[k] = base.code[i];
        table.lat[k] = base.lat[i];
        table.lon[k] = base.lon[i];
        for (const [name, labels] of ZONE_COLUMNS) {
            const idx = base[name][i];
            table[name][k] = base[labels][idx] ? idx : -1;
        }
    }
    if (n) table.extent = { first, last };
    zoneTableMemo = { revision: dataRevision, table };
    return { ...zoneTableMemo, restDay };
}

// Changements reportés pendant l'animation : base à recharger (import terminé,
// base créée) ou filtre modifié. En capture MediaRecorder, la fin de
// l'animation précède la « queue » encore filmée : on attend la fin de
// l'enregistrement pour ne pas changer la carte dans les dernières images.
function applyPendingChanges() {
    if (pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
    }
    if (!pendingReload && !pendingSelection) return;
    // Une nouvelle animation a démarré : sa propre fin reprendra la main.
    if (clock.running) return;
    if (pkg.isRecordingActive?.()) {
        pendingTimer = setTimeout(applyPendingChanges, 250);
        return;
    }
    if (pendingReload) {
        // Le chargement relit les filtres : une sélection en attente y est
        // appliquée d'elle-même.
        const { id, fit } = pendingReload;
        pendingReload = null;
        pendingSelection = null;
        loadDataset(id, { fit });
        return;
    }
    const selection = pendingSelection;
    pendingSelection = null;
    applySelection(selection);
}

// État au repos : valeurs des trois compteurs à la date de fin de l'animation.
export function evolutionRestState() {
    if (!base || !timeline) return null;
    const date = restEndDate();
    if (!date) return null;
    const day = dayIndexOf(base, date);
    clock.restDay = day;
    return {
        day,
        date,
        values: {
            actives: counterAt(timeline, day, 'active'),
            placees: counterAt(timeline, day, 'placed'),
            archivees: counterAt(timeline, day, 'archived'),
        },
    };
}

// La date de fin a changé (onglet Animation) : la carte au repos la suit.
export function evolutionRefreshRest() {
    if (clock.running || !base || !timeline) return;
    const date = restEndDate();
    if (!date) return;
    if (dayIndexOf(base, date) !== clock.restDay) pkg.showEvolutionRestState?.();
}

function restEndDate() {
    const end = pkg.options?.animation?.dateEnd;
    if (end instanceof Date && Number.isFinite(end.getTime())) return end;
    const meta = pkg.metadata?.endDate;
    return meta instanceof Date && Number.isFinite(meta.getTime()) ? meta : null;
}

export function evolutionMaxEventsInWindow(windowDays) {
    return maxEventsInWindow(timeline, windowDays);
}

// --- Popup ----------------------------------------------------------------------------------

export function renderEvolutionPopup(feature, container) {
    const row = feature?.get?.('row');
    if (!base || !Number.isInteger(row) || !container) return;
    const seq = ++popupSeq;
    const code = base.code[row];
    const status = base.status[row];
    const placed = formatDate(dateOfDayIndex(base, base.placed[row]));
    const archivedText = status === 1
        ? t('Archivée le ${date}', { date: formatDate(dateOfDayIndex(base, base.archived[row])) })
        : status === 2 ? t('Archivée (date inconnue)') : t('Active');

    container.textContent = '';
    const title = document.createElement('div');
    title.className = 'gc-popup-title';
    const link = document.createElement('a');
    link.href = `https://coord.info/${encodeURIComponent(code)}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.className = 'gc-popup-link';
    link.textContent = code;
    const name = document.createElement('span');
    name.textContent = '';
    title.append(link, name);
    const details = document.createElement('div');
    details.textContent = base.types[base.type[row]] || '-';
    const owner = document.createElement('div');
    const placedLine = document.createElement('div');
    placedLine.textContent = t('Placée le ${date}', { date: placed });
    const archivedLine = document.createElement('div');
    archivedLine.textContent = archivedText;
    container.append(title, details, owner, placedLine, archivedLine);

    // Nom, taille, D/T et propriétaire ne font pas partie des données de la
    // carte : chargés à la demande, dans le jeu dont la cache est affichée.
    const datasetId = displayedDatasetId();
    if (!datasetId) return;
    fetchJson(`${CONFIG.BASE_URL}/api/evolution/datasets/${datasetId}/caches/${encodeURIComponent(code)}`)
        .then(({ cache }) => {
            if (seq !== popupSeq || !cache) return;
            if (cache.name) name.textContent = ` - ${cache.name}`;
            const parts = [cache.type || '-', cache.size || '-', `${cache.difficulty ?? '-'}/${cache.terrain ?? '-'}`];
            details.textContent = parts.join(', ');
            owner.textContent = cache.owner || '';
        })
        .catch(() => {});
}

// --- Import de CSV --------------------------------------------------------------------------

async function handleCsvFiles(files) {
    if (!files || files.length === 0) return;
    if (importing || targetChoicePending) {
        pkg.showToast(t('Un import est déjà en cours'), 'warning', t('Import'));
        return;
    }
    if (clock.running) {
        pkg.showToast(t("Arrêtez l'animation avant d'importer."), 'warning', t('Import'));
        return;
    }
    for (const file of files) {
        const problem = !/\.(csv|txt)$/i.test(file.name)
            ? t('${name} : seuls les fichiers .csv ou .txt sont acceptés', { name: file.name })
            : file.size === 0 ? t('${name} : fichier vide', { name: file.name })
            : file.size > MAX_CSV_BYTES ? t('${name} : fichier trop volumineux (500 Mo au plus)', { name: file.name })
            : null;
        if (problem) {
            pkg.showToast(problem, 'error', t('Import'));
            return;
        }
    }

    let target = current;
    const filenames = files.map((f) => f.name);
    const unmatched = unmatchedFilenames({ dataset: current, importedFilenames, filenames });
    if (unmatched.length > 0) {
        // Fichier d'une autre zone vraisemblablement : la fusion serait
        // définitive, on demande où importer.
        const choice = await askImportTarget(filenames, unmatched);
        if (!choice) return;
        if (importing) return;
        if (clock.running) {
            pkg.showToast(t("Arrêtez l'animation avant d'importer."), 'warning', t('Import'));
            return;
        }
        target = choice.kind === 'new' ? null : datasets.find((d) => d.id === choice.id) || null;
        if (choice.kind !== 'new' && !target) return;
    }
    // Base créée pour cet import (null si la cible préexistait) : en cas
    // d'échec, elle est retirée si elle est restée vide.
    let createdDataset = null;
    if (!target) {
        // Nouvelle base au nom du premier fichier non reconnu : celui des
        // fichiers reconnus est déjà le nom de la base ouverte.
        target = await createDatasetForFile(unmatched[0] || files[0].name);
        if (!target) return;
        createdDataset = target;
    }

    setImporting(true);
    showImportProgress(t('Envoi des fichiers...'), 0);
    hideImportSummary();
    try {
        const { task_id: taskId } = await uploadFiles(target.id, files);
        await followImportTask(taskId, target.id);
    } catch (e) {
        showImportError(e.message || String(e));
        await cleanupFailedImport(createdDataset);
    } finally {
        setImporting(false);
        hideImportProgress();
    }
}

// Import raté : retire la base créée pour lui si elle est restée vide (rien
// d'importé), puis remet la liste à jour. La base affichée n'a pas changé
// pendant l'import (createDatasetForFile ne touche pas `current`) : seule la
// liste déroulante est rafraîchie, sans recharger les données. Une base qui a
// reçu des données avant une erreur catastrophique est conservée.
async function cleanupFailedImport(createdDataset) {
    if (!createdDataset) return;
    let removed = false;
    try {
        const detail = await fetchJson(`${CONFIG.BASE_URL}/api/evolution/datasets/${createdDataset.id}`);
        if ((detail.dataset?.stats?.total ?? 0) === 0) {
            const del = await fetch(`${CONFIG.BASE_URL}/api/evolution/datasets/${createdDataset.id}`, { method: 'DELETE' });
            removed = del.ok;
        }
    } catch (_) { /* la base vide reste, sans gravité */ }
    if (removed) {
        datasets = datasets.filter((d) => d.id !== createdDataset.id);
    }
    renderDatasetSelect(current?.id ?? null);
}

async function followRunningImport(taskId, datasetId) {
    setImporting(true);
    showImportProgress(t('Import en cours...'), 0);
    try {
        await followImportTask(taskId, datasetId);
    } catch (e) {
        showImportError(e.message || String(e));
    } finally {
        setImporting(false);
        hideImportProgress();
    }
}

async function followImportTask(taskId, datasetId) {
    const status = await pollTask(taskId, (progress, message) => {
        showImportProgress(message || t('Import en cours...'), progress);
    });
    const files = status.result?.files || [];
    renderImportSummary(files);
    if (status.state === 'failed') {
        throw new Error(status.error || t("L'import a échoué"));
    }
    // Nouvel export d'une zone déjà ouverte : le cadrage en cours est gardé.
    // Une lecture lancée pendant l'import ne bloque pas le rechargement : il
    // attend sa fin.
    await refreshDatasets({ selectId: datasetId, fit: 'if-outside', deferIfRunning: true });
}

function uploadFiles(datasetId, files) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const form = new FormData();
        for (const file of files) form.append('files', file, file.name);
        xhr.upload.addEventListener('progress', (e) => {
            if (!e.lengthComputable) return;
            const pct = Math.round((e.loaded / e.total) * 100);
            showImportProgress(t('Envoi des fichiers : ${pct}%', { pct }), pct);
        });
        xhr.addEventListener('load', () => {
            let data = null;
            try { data = JSON.parse(xhr.responseText); } catch (_) {}
            if (xhr.status === 202 && data?.task_id) {
                resolve(data);
            } else {
                reject(new Error(data?.message || t("Impossible de lancer l'import")));
            }
        });
        xhr.addEventListener('error', () => reject(new Error(t("Erreur réseau lors de l'envoi du fichier"))));
        xhr.addEventListener('abort', () => reject(new Error(t('Envoi du fichier annulé'))));
        xhr.open('POST', `${CONFIG.BASE_URL}/api/evolution/datasets/${datasetId}/import`);
        xhr.send(form);
    });
}

// Suit une tâche de fond jusqu'à sa fin (terminée ou en échec).
async function pollTask(taskId, onProgress) {
    let errors = 0;
    for (;;) {
        await new Promise((r) => setTimeout(r, TASK_POLL_MS));
        let status;
        try {
            status = await fetchJson(`${CONFIG.BASE_URL}/tasks/${encodeURIComponent(taskId)}?include_result=true`);
            errors = 0;
        } catch (e) {
            if (++errors >= 10) throw e;
            continue;
        }
        if (status.state === 'finished' || status.state === 'failed') return status;
        onProgress?.(Number(status.progress) || 0, status.message || '');
    }
}

// Aucune base : on en crée une au nom du premier fichier (sans l'horodatage
// que les outils d'export y ajoutent), en évitant les noms déjà pris.
async function createDatasetForFile(filename) {
    const baseName = (fileStem(filename) || t('Ma zone')).slice(0, 90);
    for (let n = 1; n <= 20; n++) {
        const name = n === 1 ? baseName : `${baseName} (${n})`;
        const response = await fetch(`${CONFIG.BASE_URL}/api/evolution/datasets`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
        });
        const data = await response.json().catch(() => ({}));
        if (response.status === 201 && data.dataset) {
            // La base n'est pas encore « ouverte » : elle ne le devient qu'une
            // fois importée et chargée (refreshDatasets). Ne pas la mettre en
            // `current` ici — sinon, si l'import échoue, la liste désignerait
            // une base vide alors que la carte affiche toujours l'ancienne.
            datasets.push(data.dataset);
            renderDatasetSelect(current?.id ?? null);
            return data.dataset;
        }
        if (response.status !== 409) {
            pkg.showToast(data.message || t('Impossible de créer la base'), 'error', t('Erreur'));
            return null;
        }
    }
    pkg.showToast(t('Impossible de créer la base'), 'error', t('Erreur'));
    return null;
}

// Modale « Où importer ces exports ? » : résout avec { kind: 'new' } ou
// { kind: 'existing', id }, ou null si l'utilisateur annule. Par défaut, une
// autre base dont le nom correspond au fichier, sinon une nouvelle base :
// jamais la base ouverte, puisque c'est elle qui ne correspond pas.
function askImportTarget(filenames, unmatched) {
    const modal = el('modalEvolutionImportTarget');
    if (!modal || !getBsModal(modal) || !current) {
        console.warn('[EVOLUTION] Modale de choix de la base indisponible : import annulé');
        return Promise.resolve(null);
    }
    targetChoicePending = true;

    const message = el('evolutionImportTargetMessage');
    if (message) {
        const quoted = unmatched.map((name) => `« ${name} »`).join(', ');
        message.textContent = unmatched.length > 1
            ? t('${files} ne correspondent pas aux exports déjà importés dans « ${name} ».', { files: quoted, name: current.name })
            : t('${file} ne correspond pas aux exports déjà importés dans « ${name} ».', { file: quoted, name: current.name });
    }
    const labelNew = el('labelEvolutionTargetNew');
    if (labelNew) {
        labelNew.textContent = t('Créer une nouvelle base « ${name} »', {
            name: fileStem(unmatched[0]) || t('Ma zone'),
        });
    }
    const labelCurrent = el('labelEvolutionTargetCurrent');
    if (labelCurrent) {
        labelCurrent.textContent = t('Ajouter à la base ouverte « ${name} » (${n} caches)', {
            name: current.name,
            n: formatNumber(current.stats?.total ?? 0),
        });
    }
    const others = datasets.filter((d) => d.id !== current.id);
    const otherRow = el('evolutionTargetOtherRow');
    if (otherRow) otherRow.hidden = others.length === 0;
    const otherSelect = el('selectEvolutionTargetOther');
    if (otherSelect) {
        otherSelect.innerHTML = '';
        for (const d of others) {
            const opt = document.createElement('option');
            opt.value = String(d.id);
            opt.textContent = t('${name} (${n} caches)', { name: d.name, n: formatNumber(d.stats?.total ?? 0) });
            otherSelect.appendChild(opt);
        }
    }

    const suggestion = suggestedImportTarget({ datasets, currentId: current.id, filenames: unmatched });
    const radio = (value) => modal.querySelector(`input[name="evolutionImportTarget"][value="${value}"]`);
    if (suggestion.kind === 'existing' && otherSelect) {
        otherSelect.value = String(suggestion.id);
        radio('other').checked = true;
    } else {
        radio('new').checked = true;
    }

    return new Promise((resolve) => {
        let choice = null;
        const cleanups = [];
        const on = (node, type, handler) => {
            if (!node) return;
            node.addEventListener(type, handler);
            cleanups.push(() => node.removeEventListener(type, handler));
        };
        // Seul point de sortie : couvre aussi Échap, le fond et la croix.
        on(modal, 'hidden.bs.modal', () => {
            cleanups.forEach((fn) => fn());
            targetChoicePending = false;
            resolve(choice);
        });
        // Choisir une base dans la liste coche l'option correspondante.
        on(otherSelect, 'change', () => { radio('other').checked = true; });
        on(el('btnEvolutionImportTargetConfirm'), 'click', () => {
            const picked = modal.querySelector('input[name="evolutionImportTarget"]:checked')?.value;
            if (picked === 'new') choice = { kind: 'new' };
            else if (picked === 'current') choice = { kind: 'existing', id: current.id };
            else if (picked === 'other' && otherSelect?.value) choice = { kind: 'existing', id: Number(otherSelect.value) };
            hideBsModal(modal);
        });
        showBsModal(modal);
    });
}

// Pendant un import, ni second import, ni changement de base.
function setImporting(active) {
    importing = active;
    const noDataset = datasets.length === 0;
    const states = {
        evolutionCsvInput: active,
        btnEvolutionEmptyStateImport: active,
        btnEvolutionCreate: active,
        selectEvolutionDataset: active || noDataset,
        btnEvolutionRename: active || noDataset,
        btnEvolutionExport: active || noDataset,
        btnEvolutionDelete: active || noDataset,
    };
    for (const [id, disabled] of Object.entries(states)) {
        const node = el(id);
        if (node) node.disabled = disabled;
    }
}

function showImportProgress(message, progress) {
    const box = el('evolutionImportProgress');
    if (box) box.hidden = false;
    const msg = el('evolutionImportMessage');
    if (msg) msg.textContent = message;
    const bar = el('evolutionImportBar');
    if (bar) {
        const pct = Math.max(0, Math.min(100, Math.round(Number(progress) || 0)));
        bar.style.width = `${pct}%`;
        bar.setAttribute('aria-valuenow', String(pct));
    }
}

function hideImportProgress() {
    const box = el('evolutionImportProgress');
    if (box) box.hidden = true;
}

function hideImportSummary() {
    const box = el('evolutionImportSummary');
    if (box) { box.hidden = true; box.textContent = ''; }
}

function showImportError(message) {
    pkg.showToast(message, 'error', t("Erreur d'import"), 8000);
}

// Compte rendu par fichier : ce qui a été ajouté, mis à jour ou écarté.
function renderImportSummary(files) {
    const box = el('evolutionImportSummary');
    if (!box) return;
    box.textContent = '';
    for (const report of files) {
        const item = document.createElement('div');
        item.className = 'evolution-import-file mb-2';
        const title = document.createElement('div');
        const strong = document.createElement('strong');
        strong.textContent = report.filename || '';
        title.appendChild(strong);
        item.appendChild(title);
        for (const line of summaryLines(report)) {
            const div = document.createElement('div');
            div.className = line.warning ? 'text-warning small' : 'small';
            div.textContent = line.text;
            item.appendChild(div);
        }
        box.appendChild(item);
    }
    box.hidden = files.length === 0;
}

function summaryLines(r) {
    if (r.error) return [{ text: r.error, warning: true }];
    const n = formatNumber;
    const lines = [{
        text: t('${read} lignes lues : ${added} nouvelles, ${updated} mises à jour, ${unchanged} inchangées', {
            read: n(r.rows_read), added: n(r.rows_new), updated: n(r.rows_updated), unchanged: n(r.rows_unchanged),
        }),
    }];
    if (r.rows_newly_archived > 0) {
        lines.push({ text: t('${n} caches archivées depuis le précédent export', { n: n(r.rows_newly_archived) }) });
    }
    if (r.rows_older > 0) {
        lines.push({ text: t('${n} lignes plus anciennes que la version déjà connue, ignorées', { n: n(r.rows_older) }) });
    }
    if (r.rows_duplicate > 0) {
        lines.push({ text: t('${n} doublons dans le fichier (version la plus récente retenue)', { n: n(r.rows_duplicate) }) });
    }
    if (r.archived_without_date > 0) {
        lines.push({ text: t('${n} caches archivées sans date d\'archivage : non affichées (option dans les filtres)', { n: n(r.archived_without_date) }), warning: true });
    }
    if (r.rows_invalid > 0) {
        const reasons = Object.entries(r.invalid || {}).map(([k, v]) => `${invalidReasonLabel(k)} : ${n(v)}`).join(', ');
        lines.push({ text: t('${n} lignes invalides ignorées (${reasons})', { n: n(r.rows_invalid), reasons }), warning: true });
    }
    if (r.archive_before_placement > 0) {
        lines.push({ text: t('${n} dates d\'archivage antérieures au placement (disparition le jour du placement)', { n: n(r.archive_before_placement) }), warning: true });
    }
    if (r.reactivated > 0) {
        lines.push({ text: t('${n} caches réactivées : leur ancienne date d\'archivage est ignorée', { n: n(r.reactivated) }) });
    }
    if (r.bad_archive_date > 0) {
        // Date ignorée : la cache est traitée comme une archivée sans date
        // (comptée dans « archivées sans date », masquée par défaut).
        lines.push({ text: t('${n} dates d\'archivage illisibles, ignorées (formats lus : AAAA-MM-JJ, JJ/MM/AAAA)', { n: n(r.bad_archive_date) }), warning: true });
    }
    if (r.missing_exported_at > 0) {
        // Sans horodatage d'export, une ligne passe pour la plus ancienne
        // version d'une cache : elle n'écrase jamais une version datée
        // (evolution_store._merge_batch).
        lines.push({
            text: r.missing_exported_at >= r.rows_valid
                ? t('Colonne « Ajouté » absente ou vide : les caches déjà connues par un export daté ne sont pas mises à jour')
                : t('${n} lignes sans date d\'export (colonne « Ajouté ») : elles ne mettent pas à jour les caches déjà connues par un export daté', { n: n(r.missing_exported_at) }),
            warning: true,
        });
    }
    if (r.us_dates > 0) {
        // Une valeur > 12 en position de mois a tranché : le fichier est au
        // format américain et toutes ses dates à slash sont lues en MM/JJ.
        lines.push({ text: t('${n} dates lues au format américain MM/JJ/AAAA (format détecté dans le fichier)', { n: n(r.us_dates) }) });
    }
    if (r.ambiguous_dates > 0) {
        // Aucune valeur décisive : repli JJ/MM, possiblement faux si le
        // fichier était en réalité au format américain.
        lines.push({ text: t('${n} dates ambiguës (jour et mois ≤ 12) lues en JJ/MM/AAAA : vérifiez-les si le fichier est au format américain', { n: n(r.ambiguous_dates) }), warning: true });
    }
    const unknownTypes = Object.keys(r.unknown_types || {});
    if (unknownTypes.length > 0) {
        lines.push({ text: t('Types non reconnus (couleur par défaut) : ${types}', { types: unknownTypes.join(', ') }), warning: true });
    }
    const unknownSizes = Object.keys(r.unknown_sizes || {});
    if (unknownSizes.length > 0) {
        lines.push({ text: t('Tailles non reconnues (gardées telles quelles) : ${sizes}', { sizes: unknownSizes.join(', ') }), warning: true });
    }
    return lines;
}

function invalidReasonLabel(reason) {
    switch (reason) {
        case 'code': return t('code GC');
        case 'coordinates': return t('coordonnées');
        case 'placed': return t('date de placement');
        default: return reason;
    }
}

// --- Statistiques et historique -----------------------------------------------------------

function renderStats() {
    const box = el('evolutionStats');
    if (!box) return;
    const s = current?.stats;
    if (!s || !s.total) {
        box.textContent = current ? t('Base vide : importez un export CSV.') : '';
        return;
    }
    const parts = [
        t('${n} caches', { n: formatNumber(s.total) }),
        t('${n} actives', { n: formatNumber(s.active) }),
        t('${n} archivées', { n: formatNumber(s.archived) }),
    ];
    if (s.archived_no_date) {
        parts.push(t('${n} archivées sans date', { n: formatNumber(s.archived_no_date) }));
    }
    if (s.min_placed && s.max_placed) {
        parts.push(t('placements du ${from} au ${to}', {
            from: formatDate(pkg.parseLocalDate(s.min_placed)),
            to: formatDate(pkg.parseLocalDate(s.max_placed)),
        }));
    }
    if (s.snapshot_date) {
        parts.push(t('export du ${date}', { date: formatDate(pkg.parseLocalDate(s.snapshot_date)) }));
    }
    box.textContent = parts.join(' · ');
}

async function loadImportHistory(datasetId) {
    try {
        const data = await fetchJson(`${CONFIG.BASE_URL}/api/evolution/datasets/${datasetId}`);
        if (current?.id !== datasetId) return;
        if (data.dataset) {
            current = data.dataset;
            renderStats();
        }
        renderImportHistory(data.imports || []);
    } catch (_) {
        renderImportHistory([]);
    }
}

function renderImportHistory(imports) {
    const details = el('evolutionImportHistory');
    const list = el('evolutionImportHistoryList');
    importedFilenames = imports.map((entry) => entry.filename || '');
    if (!details || !list) return;
    list.textContent = '';
    for (const entry of imports) {
        const li = document.createElement('li');
        const r = entry.report || {};
        const when = formatDate(pkg.parseLocalDate(String(entry.imported_at || '').slice(0, 10)));
        li.textContent = t('${date} · ${file} : ${added} nouvelles, ${updated} mises à jour', {
            date: when,
            file: entry.filename || '',
            added: formatNumber(r.rows_new ?? 0),
            updated: formatNumber(r.rows_updated ?? 0),
        });
        list.appendChild(li);
    }
    details.hidden = imports.length === 0;
}

// --- Création, renommage, suppression ---------------------------------------------------------

function openNameModal(mode) {
    if (mode === 'rename' && !current) return;
    nameModalMode = mode;
    const title = el('modalEvolutionNameTitle');
    if (title) title.textContent = mode === 'rename' ? t('Renommer la base') : t('Nouvelle base');
    const input = el('inputEvolutionName');
    if (input) {
        input.value = mode === 'rename' ? current.name : '';
        input.classList.remove('is-invalid');
    }
    const feedback = el('feedbackEvolutionName');
    if (feedback) feedback.textContent = '';
    showBsModal('modalEvolutionName');
    setTimeout(() => input?.focus(), 200);
}

async function confirmNameModal() {
    const input = el('inputEvolutionName');
    const name = (input?.value || '').trim();
    const rename = nameModalMode === 'rename' && current;
    const url = rename
        ? `${CONFIG.BASE_URL}/api/evolution/datasets/${current.id}`
        : `${CONFIG.BASE_URL}/api/evolution/datasets`;
    try {
        const response = await fetch(url, {
            method: rename ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.dataset) {
            if (input) input.classList.add('is-invalid');
            const feedback = el('feedbackEvolutionName');
            if (feedback) feedback.textContent = data.message || t('Nom refusé');
            return;
        }
        hideBsModal('modalEvolutionName');
        if (rename) {
            const index = datasets.findIndex((d) => d.id === data.dataset.id);
            if (index >= 0) datasets[index] = data.dataset;
            current = data.dataset;
            renderDatasetSelect(current.id);
        } else {
            await refreshDatasets({ selectId: data.dataset.id, deferIfRunning: true });
        }
    } catch (e) {
        pkg.showToast(t('Erreur : ${message}', { message: e.message }), 'error', t('Erreur'));
    }
}

// CSV fusionné de la base (sauvegarde, portage vers une autre installation :
// le fichier produit est ré-importable tel quel). Un simple changement
// d'adresse suffit : le navigateur télécharge le flux.
function exportCurrentDataset() {
    if (!current) return;
    window.location.assign(`${CONFIG.BASE_URL}/api/evolution/datasets/${current.id}/export.csv`);
}

// Codes GC de la sélection filtrée affichée (filtres de l'onglet Données,
// archivées sans date masquées selon le réglage). `withArchived` faux : les
// seules caches encore actives au dernier export (status 0).
function selectionCodes(withArchived) {
    if (!base) return [];
    const codes = [];
    for (let k = 0; k < rows.length; k++) {
        const i = rows[k];
        if (!withArchived && base.status[i] !== 0) continue;
        codes.push(base.code[i]);
    }
    return codes;
}

// Comptes affichés dans le menu d'export, recalculés à son ouverture.
function refreshExportMenu() {
    const counts = {
        btnEvolutionExportGpxActive: selectionCodes(false).length,
        btnEvolutionExportGpxAll: rows.length,
    };
    for (const [id, n] of Object.entries(counts)) {
        const btn = el(id);
        if (!btn) continue;
        btn.disabled = n === 0;
        const badge = btn.querySelector('[data-export-count]');
        if (badge) badge.textContent = `(${formatNumber(n)})`;
    }
}

// GPX de la sélection filtrée (format Pocket Query). Les codes partent en
// JSON (une sélection peut en compter des centaines de milliers), puis le
// fichier est téléchargé en flux par une simple navigation.
async function exportSelectionGpx(withArchived) {
    // Les codes exportés sont ceux des caches affichées : le jeu interrogé est
    // celui-là, pas forcément la base choisie dans la liste (import raté…).
    const datasetId = displayedDatasetId();
    if (!datasetId) return;
    const codes = selectionCodes(withArchived);
    if (codes.length === 0) {
        pkg.showToast(t('Aucune cache à exporter dans la sélection.'), 'warning', t('Export GPX'));
        return;
    }
    const url = `${CONFIG.BASE_URL}/api/evolution/datasets/${datasetId}/export.gpx`;
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ codes }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.token) throw new Error(data.message || `HTTP ${response.status}`);
        window.location.assign(`${url}?selection=${encodeURIComponent(data.token)}`);
        pkg.showToast(t('${n} caches exportées en GPX.', { n: formatNumber(codes.length) }), 'success', t('Export GPX'));
    } catch (e) {
        pkg.showToast(t('Erreur : ${message}', { message: e.message }), 'error', t('Export GPX'));
    }
}

function openDeleteModal() {
    if (!current) return;
    const message = el('evolutionDeleteMessage');
    if (message) {
        message.textContent = t('Supprimer la base « ${name} » et ses ${n} caches ? Les fichiers CSV d\'origine ne sont pas touchés.', {
            name: current.name,
            n: formatNumber(current.stats?.total ?? 0),
        });
    }
    showBsModal('modalEvolutionDelete');
}

async function confirmDelete() {
    if (!current) return;
    if (clock.running) {
        pkg.showToast(t("Arrêtez l'animation avant de supprimer la base."), 'warning', t('Attention'));
        return;
    }
    const id = current.id;
    try {
        const response = await fetch(`${CONFIG.BASE_URL}/api/evolution/datasets/${id}`, { method: 'DELETE' });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            pkg.showToast(data.message || t('Suppression impossible'), 'error', t('Erreur'));
            return;
        }
        hideBsModal('modalEvolutionDelete');
        current = null;
        try { await saveSettingsPatch({ evolution_dataset_id: null }); } catch (_) {}
        await refreshDatasets();
    } catch (e) {
        pkg.showToast(t('Erreur : ${message}', { message: e.message }), 'error', t('Erreur'));
    }
}

// --- Glisser-déposer de CSV ------------------------------------------------------------------

function setupCsvDragAndDrop() {
    if (!document.body) return;
    const overlay = document.createElement('div');
    overlay.id = 'evolutionDropOverlay';
    overlay.className = 'gpx-drop-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('div');
    inner.className = 'gpx-drop-overlay__inner';
    const icon = document.createElement('i');
    icon.className = 'ti ti-file-upload';
    const text = document.createElement('div');
    text.className = 'gpx-drop-overlay__text';
    text.textContent = t('Déposez vos exports CSV pour les ajouter à la base, une musique ou une image');
    inner.append(icon, text);
    overlay.appendChild(inner);
    document.body.appendChild(overlay);

    const hasFiles = (e) => Array.prototype.indexOf.call(e.dataTransfer?.types || [], 'Files') !== -1;
    let depth = 0;
    const hide = () => { depth = 0; overlay.classList.remove('is-visible'); };
    window.addEventListener('dragenter', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth++;
        overlay.classList.add('is-visible');
    });
    window.addEventListener('dragover', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'copy'; } catch (_) {}
    });
    window.addEventListener('dragleave', (e) => {
        if (!hasFiles(e)) return;
        depth = Math.max(0, depth - 1);
        if (depth === 0) hide();
    });
    window.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        hide();
        // Une musique rejoint le sous-onglet Musique, les images l'onglet
        // Images (posées au point du dépôt si lâchées sur la carte) ; les
        // CSV, l'import.
        const files = Array.from(e.dataTransfer.files || []);
        const music = files.find(isAudioFile);
        if (music) pkg.dropMusicFile?.(music);
        const images = files.filter(isImageFile);
        if (images.length) pkg.dropImageFiles?.(images, { x: e.clientX, y: e.clientY });
        const csv = files.filter((f) => !isAudioFile(f) && !isImageFile(f));
        if (csv.length) handleCsvFiles(csv);
    });
    window.addEventListener('dragend', hide);
}

// --- Utilitaires -------------------------------------------------------------------------------

async function fetchJson(url) {
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.message || `HTTP ${response.status}`);
    return data;
}

function formatNumber(value) {
    const number = Number(value) || 0;
    try {
        return number.toLocaleString(document.documentElement.lang || undefined);
    } catch (_) {
        return String(number);
    }
}

function formatDate(date) {
    return (date && pkg.formatDateDisplay?.(date)) || '—';
}

// Âge moyen des actives (jours) → texte compact de la balise {age_moyen} :
// même formatage que la tuile Stats (stats_panels.js › meanAgeText), « — »
// tant qu'il n'y a pas d'active.
function meanAgeDaysText(days) {
    if (!Number.isFinite(days)) return '—';
    if (days >= 365.25) return t('${n} ans', { n: formatNumber(Math.round(days / 36.525) / 10) });
    if (days >= 60) return t('${n} mois', { n: formatNumber(Math.round(days / 30.44)) });
    return t('${n} jours', { n: formatNumber(Math.round(days)) });
}

// Plus large texte d'âge moyen sur la chronologie : sert à réserver la
// largeur de la cartouche d'infos (tagMaxes, frames.js). Quelques milliers
// de jours à deux lectures chacun — coût négligeable, une fois par sélection.
function widestMeanAgeText() {
    if (!base || !timeline || timeline.count === 0) return '';
    const index = evolutionStatsIndex();
    let widest = '';
    for (let day = timeline.firstDay; day <= timeline.lastDay; day++) {
        const text = meanAgeDaysText(evolutionMeanActiveAge(index, day));
        if (text.length > widest.length) widest = text;
    }
    return widest;
}

// Valeurs texte de la ligne d'infos qui priment sur les compteurs animés
// (interface du moteur, lifecycle_engine.mjs) : pic d'actives de toute la
// chronologie, âge moyen des actives au jour affiché. Le jour courant est
// celui de l'horloge — la veille du début en début d'animation, le jour de
// repos hors lecture.
function evolutionInfosValues() {
    if (!base || !timeline) return {};
    const day = clock.running ? clock.day : clock.restDay;
    const index = evolutionStatsIndex();
    return {
        pic: timeline.peakActive || 0,
        age_moyen: meanAgeDaysText(evolutionMeanActiveAge(index, day)),
    };
}

// --- Moteur « cycle de vie » ------------------------------------------------------------------
//
// mapgl.js pilote l'animation par ce moteur (lifecycle_engine.mjs) plutôt que
// par des appels nommés : la page Mes poses enregistre le sien de la même façon.
const EVOLUTION_ENGINE = Object.freeze({
    id: 'evolution',
    counterKeys: Object.freeze(['actives', 'placees', 'archivees']),
    infosTags: EVOLUTION_INFO_TAGS,
    hasData: evolutionHasData,
    infosTemplate: evolutionInfosTemplate,
    infosValues: evolutionInfosValues,
    infosTemplateKey: 'evolution_infos_template',
    setInfosTemplate: setEvolutionInfosTemplate,
    begin: (startDate, endDate, at, { stagger = false } = {}) => evolutionBegin(startDate, endDate, at, stagger),
    step: evolutionStep,
    frameVars: evolutionFrameVars,
    end: evolutionEnd,
    restState: evolutionRestState,
    refreshRest: evolutionRefreshRest,
    applySelection: evolutionApplySelection,
    statsIndex: evolutionStatsIndex,
    maxEventsInWindow: evolutionMaxEventsInWindow,
    renderPopup: renderEvolutionPopup,
    // Le flash de disparition peut être le seul actif (pause de fin).
    hasOwnFlashes: () => {
        const mode = pkg.options?.flash?.disappear?.mode;
        return !!mode && mode !== 'none';
    },
});

if (isEvolutionPage()) registerLifecycleEngine(EVOLUTION_ENGINE);
