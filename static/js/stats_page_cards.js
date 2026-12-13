// Page Statistiques : cartes du tableau — construction, calcul des
// résultats, chiffres clés et dessin des graphiques.

import { t } from './notifications.js';
import { FILTER_FIELDS, chartSources, evolutionDatasetOf, overlayCutsPeriods, periodsAreMultiple } from './chart_spec.mjs';
import { OTHERS_KEY, runChartQueries } from './chart_query.mjs';
import { foundDaysOf, runZoneQuery } from './chart_zones.mjs';
import { describeFilters } from './chart_filters.mjs';
import {
    buildChartOption, calendarCell, calendarYears, challengeText, chartHeight, laidOutInPixels, numberModel, trendModel, verdictModel, withClickHint,
} from './chart_echarts.mjs';
import { chartAnimates } from './chart_video.mjs';
import { chartLinksToMap, evolutionTimeLinkable } from './chart_map_link.mjs';
import { chartOpensCache } from './cache_sheet.mjs';
import { isImageSpec } from './image_tile.mjs';
import { panelFromSpec } from './chart_panel_link.mjs';
import {
    effectiveQueryOptions, GRID_COLUMNS, hasOwnPeriod, HEIGHT_PIXELS, MAX_ITEMS, numberContext, SIZE_COLUMNS,
    trailingColumns,
} from './dashboard_model.mjs';
import {
    activeDashboard, allPeriodSpan, attributeName, chartTitle, datasetName, filterValueLabel, periodsBadge, renderToolbar,
} from './stats_page_dashboard.js';
import { dataToday, tableOf } from './stats_page_data.js';
import { renderPreview } from './stats_page_editor.js';
import { imageBlock } from './stats_page_image.js';
import { clickHint, confirmMapLink, onChartClick } from './stats_page_links.js';
import { $, echartsLocale, readTokens, state } from './stats_page_state.js';
import { applyChartTheme } from './stats_page_themes.js';
import { addGeoListener } from './zone_geo.js';
import {
    fallbackCountries, frameCountriesOf, geoFilesFailed, retryZoneGeo, setGeoListener, zoneAreas, zoneMapFor,
} from './stats_page_geo.js';

// Cartes reconstruites ou réutilisées : une carte dont le contenu (item +
// état de ses sources) n'a pas changé garde son DOM et son instance ECharts —
// déplacer, renommer ou ajouter une carte ne redessine pas tout le tableau.
function cardKey(item) {
    const failed = chartSources(item.spec).some((s) => state.sourceErrors.has(s));
    return JSON.stringify(item) + (failed ? '|erreur' : '');
}

function releaseCard(id) {
    state.charts.get(id)?.dispose();
    state.charts.delete(id);
    state.rendered.delete(id);
    state.deferred.delete(id);
}

// Les états de menu qui dépendent de la position, pas du contenu.
function syncCardMenuState(card, index, count) {
    const set = (action, disabled) => {
        const button = card.querySelector('[data-action=' + action + ']');
        if (button) button.disabled = disabled;
    };
    set('duplicate', count >= MAX_ITEMS);
    set('before', index === 0);
    set('after', index === count - 1);
}

export function renderDashboard() {
    // Couleurs du tableau affiché (le sien ou celles de la page).
    applyChartTheme();
    renderToolbar();
    const dashboard = activeDashboard();
    const grid = $('statsGrid');
    const count = dashboard.items.length;

    const previous = new Map();
    for (const el of grid.querySelectorAll('.stats-card')) previous.set(el.dataset.chartId, el);

    const placed = dashboard.items.map((item, index) => {
        const key = cardKey(item);
        let card = previous.get(item.spec.id);
        if (card) previous.delete(item.spec.id);
        if (card && card.dataset.itemKey !== key) {
            releaseCard(item.spec.id); // contenu changé : instance libérée
            card = null;
        }
        if (!card) {
            card = cardElement(item, index, count);
            card.dataset.itemKey = key;
        }
        syncCardMenuState(card, index, count);
        return card;
    });
    // Cartes retirées ou remplacées : leurs instances ECharts sont libérées.
    for (const [id] of previous) releaseCard(id);
    state.results.clear();
    state.resizeObserver.disconnect();
    grid.replaceChildren(...placed, addTile());
    syncAddTile();
    $('statsGridEmpty').hidden = count > 0;
    $('btnStatsAddChart').disabled = count >= MAX_ITEMS;
    renderAllCharts();
}

// Tuile « + Ajouter un graphique » dans le trou de fin de grille : la
// dernière rangée incomplète laissait une demi-ligne vide. Créée une fois,
// remise en fin de grille à chaque rendu (renderDashboard).
let tileEl = null;
function addTile() {
    if (!tileEl) {
        tileEl = document.createElement('button');
        tileEl.type = 'button';
        tileEl.className = 'stats-add-tile';
        tileEl.innerHTML = '<i class="ti ti-plus" aria-hidden="true"></i>';
        tileEl.append(document.createTextNode(t('Ajouter un graphique')));
        // Le bouton de la barre reste l'accès principal (clavier compris).
        tileEl.tabIndex = -1;
        tileEl.addEventListener('click', () => $('btnStatsAddChart').click());
    }
    return tileEl;
}

// Colonnes libres en fin de grille, au placement réel des cartes (leur
// largeur dépend de la fenêtre : S = 4, 6 ou 12 colonnes…). Un vrai trou
// reçoit la tuile à la hauteur de sa rangée ; sinon (dernière rangée pleine,
// ou reste trop étroit) elle passe sur une rangée à elle, pleine largeur et
// basse. Masquée sans carte (l'état vide a son propre bouton) et au plafond.
const TILE_MIN_COLUMNS = 3;
export function syncAddTile() {
    const grid = $('statsGrid');
    const tile = grid.querySelector('.stats-add-tile');
    if (!tile) return;
    const cards = [...grid.querySelectorAll('.stats-card')];
    const open = cards.length > 0 && cards.length < MAX_ITEMS;
    const free = open ? trailingColumns(cards.map(cardColumns)) : 0;
    const ownRow = free < TILE_MIN_COLUMNS;
    tile.hidden = !open;
    tile.classList.toggle('stats-add-tile-row', ownRow);
    tile.style.gridColumn = 'span ' + (ownRow ? GRID_COLUMNS : free);
}

function cardColumns(card) {
    const span = /span\s+(\d+)/.exec(getComputedStyle(card).gridColumnStart)?.[1];
    return Math.min(GRID_COLUMNS, Number(span) || GRID_COLUMNS);
}

// Sélecteur d'une carte (identifiant hexadécimal, sans caractère à échapper).
export function cardSelector(id) {
    return '[data-chart-id=' + CSS.escape(id) + ']';
}

function cardElement(item, index, count) {
    const { spec } = item;
    const card = document.createElement('article');
    card.className = `stats-card stats-size-${item.size}`;
    card.style.setProperty('--stats-cols', SIZE_COLUMNS[item.size]);
    card.style.setProperty('--stats-chart-height', HEIGHT_PIXELS[item.height || 'M'] + 'px');
    card.dataset.chartId = spec.id;
    card.dataset.chart = spec.view.chart;
    card.dataset.height = item.height || 'M';

    const header = document.createElement('header');
    header.className = 'stats-card-header';
    // Poignée : glisser la carte ailleurs dans la grille (le menu garde
    // « Déplacer avant / après » pour le clavier).
    const grip = document.createElement('span');
    grip.className = 'stats-card-grip ti ti-grip-vertical';
    grip.title = t('Glisser pour déplacer');
    grip.setAttribute('aria-hidden', 'true');
    header.append(grip);
    const title = document.createElement('h2');
    title.className = 'stats-card-title';
    // Une image sans légende n'a pas de titre affiché (« Image » resterait
    // au-dessus d'elle sans rien dire).
    title.textContent = isImageSpec(spec) ? spec.title : chartTitle(spec);
    // Le titre est tronqué à l'affichage : la bulle le donne en entier.
    title.title = title.textContent;
    header.append(title);
    if (hasOwnPeriod(spec) || periodsAreMultiple(spec.periods)) {
        const badge = document.createElement('span');
        badge.className = 'stats-card-period';
        badge.textContent = periodsBadge(spec);
        if (hasOwnPeriod(spec)) {
            // Épinglée : ce graphique ne suit pas le menu « Période » du
            // tableau. L'icône porte le sens pour les lecteurs d'écran (le
            // texte de la pastille reste la seule période).
            badge.classList.add('is-own');
            badge.title = t('Période propre à ce graphique : il ne suit pas le menu « Période »') + ' — ' + badge.textContent;
            const pin = document.createElement('i');
            pin.className = 'ti ti-pin';
            pin.setAttribute('role', 'img');
            pin.setAttribute('aria-label', t('Période propre à ce graphique'));
            badge.prepend(pin);
        } else {
            badge.title = badge.textContent;
        }
        header.append(badge);
    }
    header.append(isImageSpec(spec) ? imageMenu(count) : cardMenu(spec, index, count));
    card.append(header);
    if (spec.filters !== null) {
        // Filtres propres, VISIBLES (plus seulement en infobulle) : ils
        // remplacent ceux du tableau de bord — le périmètre se lit d'un coup.
        const scope = document.createElement('p');
        scope.className = 'stats-card-scope';
        const icon = document.createElement('i');
        icon.className = 'ti ti-filter stats-card-filter';
        icon.setAttribute('aria-hidden', 'true');
        const described = describeFilters(spec.filters, filterValueLabel)
            .map(({ field, values }) => state.labels.filterField(field) + ' : ' + values.join(', '));
        const text = document.createElement('span');
        text.className = 'stats-card-scope-text';
        text.textContent = t('Filtres propres') + ' : '
            + (described.length ? described.join(' · ') : t('aucun — les filtres du tableau sont ignorés'));
        scope.append(icon, text);
        scope.title = t('Ces filtres remplacent ceux du tableau de bord : ${what}',
            { what: text.textContent.slice(t('Filtres propres').length + 3) });
        card.append(scope);
    }

    // Bilan d'une comparaison de deux périodes, rempli avec le résultat.
    const verdict = document.createElement('p');
    verdict.className = 'stats-card-verdict';
    verdict.hidden = true;
    card.append(verdict);
    const body = document.createElement('div');
    body.className = 'stats-card-body';
    body.append(cardBodyContent(spec));
    card.append(body);
    const note = document.createElement('p');
    note.className = 'stats-card-note';
    note.hidden = true;
    card.append(note);
    // Coin : glisser pour changer la largeur (S → XL) et la hauteur.
    const resize = document.createElement('span');
    resize.className = 'stats-card-resize';
    resize.title = t('Glisser pour redimensionner');
    resize.setAttribute('aria-hidden', 'true');
    card.append(resize);
    return card;
}

// Contenu d'un corps de carte : le chiffre clé ou l'hôte du graphique.
// Réutilisé par renderAllCharts pour restaurer le conteneur après un état
// « indisponible » affiché à sa place.
function cardBodyContent(spec) {
    if (isImageSpec(spec)) return imageBlock(spec);
    if (spec.view.chart === 'number') {
        const number = document.createElement('div');
        number.className = 'stats-number';
        return number;
    }
    const host = document.createElement('div');
    host.className = 'stats-chart';
    host.setAttribute('role', 'img');
    host.setAttribute('aria-label', chartTitle(spec));
    return host;
}

// Une source n'a pas pu être chargée : le graphique affiche l'explication et
// une relance plutôt qu'un rendu qui ressemblerait à un vrai zéro.
export function unavailableBlock(failed) {
    const box = document.createElement('div');
    box.className = 'stats-card-unavailable';
    const icon = document.createElement('i');
    icon.className = 'ti ti-cloud-off';
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('p');
    const names = failed.map((source) => source.startsWith('evolution:')
        ? t('Jeu « ${name} »', { name: datasetName(source.split(':')[1]) })
        : state.labels.sourceLabel(source)).join(' · ');
    text.textContent = t('${names} : données indisponibles', { names });
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn btn-sm btn-outline-secondary stats-card-retry';
    retry.textContent = t('Réessayer');
    const refresh = document.createElement('i');
    refresh.className = 'ti ti-refresh me-1';
    refresh.setAttribute('aria-hidden', 'true');
    retry.prepend(refresh);
    box.append(icon, text, retry);
    return box;
}

// Contours des zones en échec : bloc explicite avec relance (la classe
// stats-geo-retry est volontairement distincte de stats-card-retry, qui est
// gérée par onCardAction comme relance des sources — pas de la géométrie).
export function geoErrorBlock() {
    const box = document.createElement('div');
    box.className = 'stats-card-unavailable';
    const icon = document.createElement('i');
    icon.className = 'ti ti-cloud-off';
    icon.setAttribute('aria-hidden', 'true');
    const text = document.createElement('p');
    text.textContent = t('Contours des zones indisponibles.');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn btn-sm btn-outline-secondary stats-geo-retry';
    retry.textContent = t('Réessayer');
    const refresh = document.createElement('i');
    refresh.className = 'ti ti-refresh me-1';
    refresh.setAttribute('aria-hidden', 'true');
    retry.prepend(refresh);
    retry.addEventListener('click', () => retryZoneGeo());
    box.append(icon, text, retry);
    return box;
}

export function menuButton(action, icon, label, { danger = false, disabled = false, title = '' } = {}) {
    const li = document.createElement('li');
    // La raison d'une entrée grisée va sur le <li> : un bouton disabled ne
    // montre pas sa propre bulle.
    if (title) li.title = title;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = danger ? 'dropdown-item text-danger' : 'dropdown-item';
    button.dataset.action = action;
    button.disabled = disabled;
    const i = document.createElement('i');
    i.className = `ti ${icon} me-2`;
    i.setAttribute('aria-hidden', 'true');
    button.append(i, document.createTextNode(label));
    li.append(button);
    return li;
}

// « Envoyer en panneau vidéo » : grisé (avec la raison en bulle) quand le
// graphique n'a pas d'équivalent.
function panelMenuButton(spec) {
    const out = panelFromSpec(spec, { title: '' });
    const li = menuButton('to-panel', 'ti-movie', t('Envoyer en panneau vidéo'), { disabled: Boolean(out.error) });
    if (out.error) {
        li.title = out.error === 'several-sources'
            ? t("Un panneau vidéo ne compte qu'une source.")
            : t("Ce graphique n'a pas d'équivalent en panneau vidéo.");
    }
    return li;
}

function menuWrap(menu) {
    const wrap = document.createElement('div');
    wrap.className = 'dropdown stats-card-menu';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn btn-ghost-secondary btn-icon btn-sm';
    toggle.dataset.bsToggle = 'dropdown';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', t('Actions du graphique'));
    toggle.title = t('Actions du graphique');
    const icon = document.createElement('i');
    icon.className = 'ti ti-dots';
    icon.setAttribute('aria-hidden', 'true');
    toggle.append(icon);
    menu.className = 'dropdown-menu dropdown-menu-end';
    wrap.append(toggle, menu);
    return wrap;
}

function menuDivider() {
    const li = document.createElement('li');
    li.innerHTML = '<hr class="dropdown-divider">';
    return li;
}

// Menu d'une tuile image : rien à lire ni à exporter, seulement l'édition,
// la présentation et l'organisation (les entrées de position sont tenues à
// jour par syncCardMenuState).
function imageMenu(count) {
    const menu = document.createElement('ul');
    menu.append(
        menuButton('edit', 'ti-pencil', t('Modifier')),
        menuButton('duplicate', 'ti-copy', t('Dupliquer'), { disabled: count >= MAX_ITEMS }),
        menuDivider(),
        menuButton('present', 'ti-presentation', t("Présenter à partir d'ici")),
        menuDivider(),
        menuButton('before', 'ti-arrow-left', t('Déplacer avant')),
        menuButton('after', 'ti-arrow-right', t('Déplacer après')),
        menuDivider(),
        menuButton('delete', 'ti-trash', t('Supprimer'), { danger: true }),
    );
    return menuWrap(menu);
}

function cardMenu(spec, index, count) {
    const menu = document.createElement('ul');
    const wrap = menuWrap(menu);
    // Source en échec : pas d'image ni de vidéo à produire.
    const unavailable = chartSources(spec).some((s) => state.sourceErrors.has(s));
    // Un chiffre clé n'est pas un graphique : rien à exporter en image, et
    // la raison se lit en bulle (le bouton grisé ne la porterait pas).
    const number = spec.view.chart === 'number';
    const numberHint = number && !unavailable
        ? t("Un chiffre clé n'est pas un graphique : ses valeurs s'exportent en CSV via « Voir les valeurs ».")
        : '';
    const animates = chartAnimates(spec);
    // « Exporter » : les quatre sorties regroupées dans un sous-menu, ouvert
    // à GAUCHE (le menu est dropdown-menu-end : à droite il sortirait de
    // l'écran). Montré au survol et au focus (CSS, stats_page.css) ; au
    // clic, la classe .show fait le même office pour le tactile — le clic
    // ne monte pas, sinon Bootstrap referme le menu au clic sur un
    // .dropdown-item (autoClose).
    const exportItem = document.createElement('li');
    exportItem.className = 'dropdown-submenu';
    const exportToggle = document.createElement('button');
    exportToggle.type = 'button';
    exportToggle.className = 'dropdown-item';
    exportToggle.setAttribute('aria-haspopup', 'true');
    exportToggle.setAttribute('aria-expanded', 'false');
    const exportIcon = document.createElement('i');
    exportIcon.className = 'ti ti-share me-2';
    exportIcon.setAttribute('aria-hidden', 'true');
    const exportChevron = document.createElement('i');
    exportChevron.className = 'ti ti-chevron-left';
    exportChevron.setAttribute('aria-hidden', 'true');
    exportToggle.append(exportIcon, document.createTextNode(t('Exporter')), exportChevron);
    const exportMenu = document.createElement('ul');
    exportMenu.className = 'dropdown-menu';
    exportMenu.append(
        menuButton('export', 'ti-download', t('Exporter en image (PNG)'), { disabled: unavailable || number, title: numberHint }),
        menuButton('export-svg', 'ti-vector', t('Exporter en image vectorielle (SVG)'), { disabled: unavailable || number, title: numberHint }),
        panelMenuButton(spec),
        menuButton('video', 'ti-video', t('Créer une vidéo animée'), {
            disabled: unavailable || !animates,
            title: !animates && !unavailable
                ? t('Possible pour des barres, une courbe ou une aire sur un axe de temps, un anneau ou une grille, hors écart.') : '',
        }),
    );
    exportToggle.addEventListener('click', (event) => {
        event.stopPropagation();
        const open = exportMenu.classList.toggle('show');
        exportToggle.setAttribute('aria-expanded', String(open));
    });
    // Replié à la fermeture du menu parent : la prochaine ouverture repart
    // propre (le DOM d'une carte inchangée survit à un réaffichage).
    wrap.addEventListener('hidden.bs.dropdown', () => {
        exportMenu.classList.remove('show');
        exportToggle.setAttribute('aria-expanded', 'false');
    });
    exportItem.append(exportToggle, exportMenu);
    // Entrées groupées : édition | lecture | sorties | déplacement | suppression.
    menu.append(
        menuButton('edit', 'ti-pencil', t('Modifier')),
        menuButton('duplicate', 'ti-copy', t('Dupliquer'), { disabled: count >= MAX_ITEMS }),
        menuDivider(),
        menuButton('present', 'ti-presentation', t("Présenter à partir d'ici"), { disabled: unavailable }),
        menuButton('values', 'ti-table', t('Voir les valeurs'), { disabled: unavailable }),
        menuButton('explain', 'ti-info-circle', t('Comprendre ce chiffre'), { disabled: unavailable }),
        menuDivider(),
        exportItem,
        menuDivider(),
        menuButton('before', 'ti-arrow-left', t('Déplacer avant'), { disabled: index === 0 }),
        menuButton('after', 'ti-arrow-right', t('Déplacer après'), { disabled: index === count - 1 }),
        menuDivider(),
        menuButton('delete', 'ti-trash', t('Supprimer'), { danger: true }),
    );
    return wrap;
}

// Le résultat ne dépend que de la requête effective et des données : il est
// mémorisé (dataRev invalide à chaque rechargement de source). Le cache est
// borné — l'aperçu de l'éditeur génère une clé par frappe.
const RESULT_CACHE_MAX = 300;

export function computeResult(spec, dashboard) {
    const map = spec.view.chart === 'map';
    // Carte : le résultat dépend aussi des contours chargés (surfaces pour la
    // densité, pays sans niveau 2).
    const key = JSON.stringify({ spec, period: dashboard.period, filters: dashboard.filters, focus: dashboard.focus || null,
        kind: dashboard.kind, dataset: dashboard.dataset, today: dataToday(dashboard) }) + '|' + state.dataRev
        + (map ? '|g' + state.geoRev : '');
    const cached = state.resultCache.get(key);
    if (cached) {
        // Réinsertion : l'entrée la plus ancienne partira en première.
        state.resultCache.delete(key);
        state.resultCache.set(key, cached);
        return cached;
    }
    let result = map
        ? runZoneQuery(spec, tableOf(spec.source), {
            ...effectiveQueryOptions(spec, dashboard),
            today: dataToday(dashboard),
            areas: spec.compare.normalize === 'per_km2' ? zoneAreas() : null,
            fallbackCountries: fallbackCountries(),
            // Cadrage sur un pays ou un continent : les autres pays sortent.
            frameCountries: frameCountriesOf(spec),
            // Part trouvée : mes trouvailles, croisées par code GC.
            found: spec.measure.op === 'found_share' ? foundDaysOf(tableOf('finds')) : null,
        })
        : runChartQueries(spec, tableOf, {
            ...effectiveQueryOptions(spec, dashboard),
            today: dataToday(dashboard),
            labelOf: (dim, key) => state.labels.axisLabel(dim, key, { attributeName }),
            // Part trouvée : mes trouvailles, croisées par code GC.
            found: spec.measure.op === 'found_share' ? foundDaysOf(tableOf('finds')) : null,
        });
    // Chiffre clé : de quoi le situer (écart avec la période précédente ou
    // valeur année par année), calculé et mémorisé avec lui.
    const context = map ? null : numberContext(spec, effectiveQueryOptions(spec, dashboard).periods);
    if (context) {
        result = {
            ...result,
            context: {
                kind: context.kind,
                spec: context.spec,
                result: runChartQueries(context.spec, tableOf, {
                    periods: context.periods,
                    filters: effectiveQueryOptions(spec, dashboard).filters,
                    today: dataToday(dashboard),
                }),
            },
        };
    }
    if (state.resultCache.size >= RESULT_CACHE_MAX) {
        state.resultCache.delete(state.resultCache.keys().next().value);
    }
    state.resultCache.set(key, result);
    return result;
}

export function chartContext() {
    return { labels: state.labels, tokens: state.tokens, typeColors: state.chartTypeColors || state.typeColors, attributeName,
        reduceMotion: state.reduceMotion, today: state.doc ? dataToday() : state.today, zoneMapOf: zoneMapFor };
}

// Note sous un graphique : ce qui n'est pas compté ou a été coupé.
export function cardNote(result, spec) {
    const notes = [];
    if (spec.groupBy === 'attribute' && result.meta.noAttribute) {
        notes.push(t('Sans attribut : ${n}', { n: result.meta.noAttribute }));
    }
    if (spec.measure.op === 'survival') {
        // Survie : générations espacées (palette), événements écartés.
        if (result.truncated) notes.push(t('Quelques générations seulement, régulièrement espacées.'));
        if (result.meta.events) notes.push(t('Événements écartés : ${n}', { n: new Intl.NumberFormat(state.labels.locale).format(result.meta.events) }));
    } else if (overlayCutsPeriods(spec, result)) {
        // Superposées : le côte à côte les montrerait toutes (l'éditeur le
        // propose d'un clic).
        notes.push(t('Seules les ${n} périodes les plus récentes sont superposées : « côte à côte » les montre toutes.',
            { n: result.periods.length }));
    } else if (result.truncated) {
        // 8 pour les séries d'un graphique, davantage pour les vignettes
        // d'une carte (SIDE_MAX_FRAMES) : le nombre gardé.
        const n = result.periods.length;
        notes.push(t('Seules les ${n} périodes les plus récentes sont affichées.', { n }));
    }
    const chart = spec.view.chart;
    if (chart === 'challenge' && result.meta.unknown) {
        const n = result.meta.unknown;
        notes.push(spec.groupBy === 'dt' ? t('Sans D/T : ${n}', { n }) : t('Sans date de publication : ${n}', { n }));
    }
    if ((chart === 'calendar' || chart === 'challenge' || chart === 'bump' || chart === 'lifeline'
        || (chart === 'heatmap' && spec.compare.layout !== 'side'))
        && result.periods.length > 1) {
        notes.push(t('Seule la première période est dessinée.'));
    }
    // « Autres » masqué (chart_query.mjs › hideOthers) : sa valeur, quand
    // elle est seule et se lit (une série), sinon sa simple mention.
    if (result.othersHidden) {
        const values = result.othersHidden.values.filter((v) => v !== null && v !== undefined);
        if (values.length === 1 && values[0] > 0) {
            const value = state.labels.formatValue(values[0], spec.measure, { normalize: result.normalize });
            notes.push(t('« Autres » (${value}) non dessiné', { value }));
        } else if (values.some((v) => v > 0)) {
            notes.push(t('« Autres » non dessiné'));
        }
    }
    // Frise : les caches au-delà du plafond (« Autres ») ne sont pas dessinées.
    if (chart === 'lifeline' && result.keys.includes(OTHERS_KEY)) {
        notes.push(t('Seules les ${n} caches les plus actives sont dessinées.', { n: spec.view.top }));
    }
    // Lancement : une moyenne par cache dès qu'une série en réunit plusieurs.
    if (spec.measure.op === 'launch' && spec.splitBy !== 'cache' && result.meta.caches > 1) {
        notes.push(t('Moyenne par cache, parmi celles qui avaient déjà cet âge.'));
    }
    if (chart === 'calendar' && calendarYears(result).truncated) {
        notes.push(t('Seules les 3 années les plus récentes sont dessinées.'));
    }
    if (chart === 'map' && result.meta.unknown) {
        notes.push(t('Hors carte : ${n}', { n: result.meta.unknown }));
    }
    if (chart === 'map' && result.meta.outOfFrame) {
        notes.push(t('Hors du cadre : ${n}', { n: result.meta.outOfFrame }));
    }
    if (result.toDate) {
        const date = new Intl.DateTimeFormat(state.labels.locale, { day: 'numeric', month: 'long', timeZone: 'UTC' })
            .format(new Date(result.toDate.day * 86400000));
        notes.push(t('Comparaison à date : chaque période est arrêtée au ${date}.', { date }));
    }
    if (!result.meta.rows) notes.push(t('Aucune donnée sur cette période.'));
    return notes.join(' · ');
}

export function renderNumber(container, result, spec, dashboard) {
    const entries = numberModel(result, spec, chartContext());
    container.replaceChildren();
    for (const entry of entries) {
        const block = document.createElement('div');
        block.className = 'stats-number-block';
        const value = document.createElement('div');
        value.className = 'stats-number-value';
        value.textContent = entry.text;
        const caption = document.createElement('div');
        caption.className = 'stats-number-caption';
        const { periods } = effectiveQueryOptions(spec, dashboard);
        caption.textContent = entry.label || state.labels.periodShownLabel(periods[0], allPeriodSpan(result, dashboard));
        block.append(value, caption);
        // Record daté : ses jours, et la carte de ces jours-là.
        if (entry.record) {
            const record = document.createElement('div');
            record.className = 'stats-number-record';
            record.textContent = entry.record;
            block.append(record);
            if (chartClickable(spec, result)) {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-link btn-sm stats-number-map';
                button.innerHTML = '<i class="ti ti-map me-1" aria-hidden="true"></i>';
                button.append(document.createTextNode(t('Voir sur la carte')));
                const seriesIndex = entries.indexOf(entry);
                button.addEventListener('click', () => confirmMapLink(spec.id, { seriesIndex, keyIndex: 0 }));
                block.append(button);
            }
        }
        if (entry.outlook) block.append(outlookBlock(entry.outlook));
        if (entry.delta) block.append(deltaLine(entry.delta));
        if (entries.length === 1 && result.context) {
            const situated = contextBlock(result.context);
            if (situated) block.append(situated);
        }
        container.append(block);
    }
}

// Contexte d'un chiffre clé (numberContext) : l'écart avec la période
// précédente, ou les mini-barres année par année. null : rien à montrer.
function contextBlock(context) {
    if (context.kind === 'delta') {
        const delta = numberModel(context.result, context.spec, chartContext())[0]?.delta;
        return delta ? deltaLine(delta) : null;
    }
    const model = trendModel(context.result, context.spec, chartContext());
    if (!model) return null;
    const wrap = document.createElement('div');
    wrap.className = 'stats-number-trend';
    wrap.setAttribute('role', 'img');
    wrap.setAttribute('aria-label', model.text);
    for (const bar of model.bars) {
        const el = document.createElement('span');
        el.className = 'stats-number-trend-bar';
        el.classList.toggle('is-partial', bar.partial);
        // Une valeur non nulle reste visible (2 % au moins).
        el.style.height = (bar.value > 0 ? Math.max(2, bar.level * 100) : 0).toFixed(1) + '%';
        el.title = t('${label} : ${value}', { label: bar.label, value: bar.text });
        wrap.append(el);
    }
    return wrap;
}

// Objectif (barre de progression) et projection d'un chiffre clé.
function outlookBlock(outlook) {
    const wrap = document.createElement('div');
    wrap.className = 'stats-number-outlook';
    if (outlook.goal) {
        const bar = document.createElement('div');
        bar.className = 'stats-goal';
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-valuemin', '0');
        bar.setAttribute('aria-valuemax', String(outlook.goal));
        bar.setAttribute('aria-valuenow', String(Math.min(outlook.value, outlook.goal)));
        bar.setAttribute('aria-valuetext', outlook.progress);
        bar.classList.toggle('is-reached', outlook.reached);
        const fill = document.createElement('div');
        fill.className = 'stats-goal-fill';
        fill.style.width = (outlook.ratio * 100).toFixed(1) + '%';
        bar.append(fill);
        const progress = document.createElement('div');
        progress.className = 'stats-goal-text';
        progress.textContent = outlook.progress;
        wrap.append(bar, progress);
    }
    for (const text of outlook.lines) {
        const line = document.createElement('div');
        line.className = 'stats-goal-line';
        line.textContent = text;
        wrap.append(line);
    }
    return wrap;
}

// « ▲ +12 (+18 %) par rapport à 2025 » : la flèche porte le sens (et sa
// couleur), le texte reste dans les couleurs de texte.
function deltaLine(delta) {
    const line = document.createElement('div');
    line.className = 'stats-number-delta';
    line.classList.add(delta.sign > 0 ? 'is-up' : delta.sign < 0 ? 'is-down' : 'is-flat');
    const icon = document.createElement('i');
    icon.className = `ti ${delta.sign > 0 ? 'ti-trending-up' : delta.sign < 0 ? 'ti-trending-down' : 'ti-minus'}`;
    icon.setAttribute('aria-hidden', 'true');
    const text = delta.ratio ? delta.text + ' (' + delta.ratio + ')' : delta.text;
    line.append(icon, document.createTextNode(' ' + text + ' ' + delta.versus));
    return line;
}

// Bilan d'une comparaison de deux périodes (verdictModel) : « 2026 à ce
// jour : 343 · ▼ −9 (−2,6 %) par rapport au 15 nov. 2025 » — vide sans bilan.
export function fillVerdict(el, result, spec) {
    const model = result ? verdictModel(result, spec, chartContext()) : null;
    el.hidden = !model;
    if (!model) {
        el.replaceChildren();
        return;
    }
    const lead = document.createElement('strong');
    lead.textContent = model.lead;
    const delta = deltaLine(model);
    delta.classList.replace('stats-number-delta', 'stats-verdict-delta');
    el.replaceChildren(lead, delta);
}

// Les marques d'un graphique ouvrent-elles la carte ? (curseur « main »)
export const TIME_DIMS = new Set(['year', 'quarter', 'month', 'week', 'day']);
// La valeur cliquée a-t-elle un équivalent dans les filtres ou la période
// du tableau (« Filtrer ce tableau », stats_page_links.js › dashboardScope) ?
const SCOPE_FIELDS = new Set(FILTER_FIELDS);
export function scopeFilterable(spec, result) {
    return spec.view.chart !== 'challenge' && (SCOPE_FIELDS.has(result.dim) || result.dim === 'dt'
        || (TIME_DIMS.has(result.dim) && !result.elapsedUnit) || Boolean(spec.splitBy) || result.periods.length > 1);
}

export function chartClickable(spec, result) {
    if (isImageSpec(spec)) return false;
    // Par cache (Mes poses) : une cache ouvre sa fiche.
    if (chartOpensCache(spec)) return Boolean(result?.keys?.length);
    // Carte par zones : une zone ouvre la carte à la date de sa vignette.
    if (spec.view.chart === 'map') return Boolean(result?.keys?.length);
    // Évolution : une date ouvre la carte du jeu en pause, une catégorie
    // filtre le tableau (pas de sélection persistée sur /evolution).
    if (evolutionDatasetOf(spec.source)) {
        if (['number', 'heatmap', 'radar'].includes(spec.view.chart)) return false;
        return evolutionTimeLinkable(result.dim) || scopeFilterable(spec, result);
    }
    if (!chartLinksToMap(spec) || result.delta) return false;
    // Chiffre clé : seulement un record daté (« Voir sur la carte »).
    if (spec.view.chart === 'number') return spec.measure.op === 'max_per_day' || spec.measure.op === 'streak';
    return !['heatmap', 'radar'].includes(spec.view.chart);
}

// Bilan d'une grille de défi (relevé E2E).
export function challengeSnapshot(result) {
    const text = result?.grid ? challengeText(result, chartContext()) : null;
    if (!text) return null;
    const { filled, available, loops, next } = text.summary;
    return { metric: result.grid.metric, filled, available, loops, next: next.length,
        coverage: text.coverage, tours: text.tours, missing: text.missing };
}

// `fill` : hauteur à prendre quand le graphique n'impose pas la sienne
// (présentation : tout l'écran).
// Redimensionne une instance dont l'hôte a changé de taille, sans toucher
// aux autres (voir renderChartInto).
export function resizeIfNeeded(chart, host) {
    if (chart && (chart.getWidth() !== host.clientWidth || chart.getHeight() !== host.clientHeight)) chart.resize();
}

export function renderChartInto(host, result, spec, { fill = 0 } = {}) {
    const width = host.clientWidth || host.parentElement?.clientWidth || 0;
    // Calendrier : un bandeau par année, la carte s'allonge.
    const height = chartHeight(result, spec, width);
    host.style.height = height ? height + 'px' : (fill ? fill + 'px' : '');
    // Carte par zones : placée en pixels aux bonnes proportions (hauteur
    // réelle de l'hôte, une fois sa hauteur posée), redessinée quand la
    // taille change (onHostsResized).
    const drawnHeight = height || fill || host.clientHeight || 0;
    // Le clic n'agit que dans une carte du tableau (pas en présentation ni
    // dans l'aperçu de l'éditeur) : curseur « main » et aide d'infobulle là
    // seulement.
    const clickable = Boolean(host.closest('.stats-card')) && chartClickable(spec, result);
    const option = withClickHint(buildChartOption(result, spec, { ...chartContext(), width, height: drawnHeight }),
        clickable ? clickHint(spec, result) : null, state.tokens);
    if (!clickable) {
        for (const series of option.series || []) series.cursor = 'default';
    }
    // Cases en pixels (vignettes, petits graphiques, anneaux) : la taille
    // dessinée, pour redessiner quand elle change (onHostsResized).
    if (laidOutInPixels(result, spec)) host.dataset.mapSize = `${width}x${drawnHeight}`;
    else delete host.dataset.mapSize;
    // Les cases du calendrier ont une taille en pixels, calculée sur la
    // largeur : un redimensionnement qui la change impose un nouveau dessin
    // (onHostsResized), pas un simple resize().
    if (spec.view.chart === 'calendar') host.dataset.calendarCell = String(calendarCell(width));
    else delete host.dataset.calendarCell;
    // Grille de défi : cases carrées et centrées sur la largeur dessinée.
    if (spec.view.chart === 'challenge') host.dataset.challengeWidth = String(width);
    else delete host.dataset.challengeWidth;
    let chart = window.echarts.getInstanceByDom(host);
    const first = !chart;
    if (first) {
        chart = window.echarts.init(host, null, { locale: echartsLocale(), renderer: 'canvas' });
        chart.on('click', (params) => onChartClick(host, params));
    } else {
        // Hauteur changée (grille qui s'allonge…) : l'ancien dessin prend
        // d'abord la nouvelle taille, la transition part de là.
        resizeIfNeeded(chart, host);
    }
    // Premier dessin posé d'un coup (comme toujours à l'écran : le resize()
    // qui suivait coupait aussi l'entrée) ; ensuite, transitions.
    chart.setOption(first ? { ...option, animation: false } : option, true);
    // Seulement si la taille a changé : resize() redessine sans animation et
    // terminait d'un coup la transition que setOption vient de lancer (les
    // barres sautaient à leur nouvelle hauteur au lieu d'y glisser).
    resizeIfNeeded(chart, host);
    return chart;
}

// Résultat d'une tuile image : vide, de la forme d'un résultat de requête
// (relevés, présentation, vidéo le lisent sans cas particulier).
const IMAGE_RESULT = Object.freeze({
    image: true, keys: Object.freeze([]), series: Object.freeze([]), periods: Object.freeze([]),
    delta: null, meta: Object.freeze({ rows: 0 }),
});

// Au-delà de ce nombre de cartes, celles hors écran ne sont dessinées qu'à
// l'approche (le résultat est calculé quand même : exports et relevés exacts).
const DEFER_CHARTS_BEYOND = 12;
const DEFER_MARGIN_PX = 400;

function nearViewport(host) {
    const rect = host.getBoundingClientRect();
    return rect.bottom > -DEFER_MARGIN_PX && rect.top < window.innerHeight + DEFER_MARGIN_PX;
}

// Dessine le contenu d'une carte : bloc « indisponible », chiffre clé ou
// graphique ECharts (différé si la carte est loin de l'écran).
function renderCard(item, card, dashboard, { force = false } = {}) {
    const { spec } = item;
    const body = card.querySelector('.stats-card-body');
    const note = card.querySelector('.stats-card-note');
    const verdict = card.querySelector('.stats-card-verdict');
    if (isImageSpec(spec)) {
        // Rien à calculer : l'image se charge seule (imageBlock). Le
        // résultat fixe la fait entrer dans la présentation et la vidéo.
        state.results.set(spec.id, { result: IMAGE_RESULT, spec });
        note.hidden = true;
        verdict.hidden = true;
        return;
    }
    const failed = chartSources(spec).filter((s) => state.sourceErrors.has(s));
    if (failed.length) {
        state.results.set(spec.id, { result: null, spec, error: failed });
        state.rendered.delete(spec.id);
        note.hidden = true;
        fillVerdict(verdict, null, spec);
        body.replaceChildren(unavailableBlock(failed));
        return;
    }
    const computeStart = performance.now();
    const result = computeResult(spec, dashboard);
    // Mesures lisibles dans devtools et moissonnables par les tests
    // (performance.getEntriesByType('measure')) : coût calcul / dessin.
    performance.measure('stats:compute', { start: computeStart, detail: { id: spec.id, chart: spec.view.chart } });
    state.results.set(spec.id, { result, spec });
    // Après un état « indisponible », remettre le conteneur attendu.
    if (!body.querySelector('.stats-chart, .stats-number')) {
        body.replaceChildren(cardBodyContent(spec));
    }
    note.textContent = cardNote(result, spec);
    note.hidden = !note.textContent;
    fillVerdict(verdict, result, spec);
    const seen = state.rendered.get(spec.id);
    const fresh = seen?.result === result && seen.tokensRev === state.tokensRev
        && (spec.view.chart !== 'map' || seen.geoRev === state.geoRev);
    if (spec.view.chart === 'number') {
        if (!fresh) {
            renderNumber(card.querySelector('.stats-number'), result, spec, dashboard);
            state.rendered.set(spec.id, { result, tokensRev: state.tokensRev });
        }
        return;
    }
    const host = card.querySelector('.stats-chart');
    if (state.charts.has(spec.id) && fresh) {
        // Même requête, même thème : l'instance déjà dessinée suffit.
        state.resizeObserver.observe(host);
        return;
    }
    // Grande collection, carte loin de l'écran : dessin différé à l'approche —
    // sauf pour un dessin forcé (export, impression : tout doit être là).
    if (!force && !window.echarts.getInstanceByDom(host) && dashboard.items.length > DEFER_CHARTS_BEYOND && !nearViewport(host)) {
        host.classList.add('is-pending');
        state.deferred.add(spec.id);
        state.lazyObserver.observe(host);
        return;
    }
    host.classList.remove('is-pending');
    state.deferred.delete(spec.id);
    state.lazyObserver?.unobserve(host);
    // Contours en échec : bloc explicite avec relance plutôt que le
    // placeholder ECharts sans issue. geoFilesFailed() évite un second
    // zoneMapFor quand rien n'a échoué.
    if (spec.view.chart === 'map' && geoFilesFailed() && zoneMapFor(result, spec).error) {
        releaseCard(spec.id);
        note.hidden = true;
        body.replaceChildren(geoErrorBlock());
        return;
    }
    const drawStart = performance.now();
    state.charts.set(spec.id, renderChartInto(host, result, spec));
    performance.measure('stats:draw', { start: drawStart, detail: { id: spec.id, chart: spec.view.chart } });
    state.rendered.set(spec.id, { result, tokensRev: state.tokensRev, geoRev: state.geoRev });
    state.resizeObserver.observe(host);
}

// Contours arrivés (ou en échec) : les cartes et l'aperçu de l'éditeur sont
// recalculés et redessinés, une fois par image même si plusieurs fichiers
// arrivent ensemble.
let geoRedraw = 0;
setGeoListener(() => {
    if (geoRedraw) return;
    geoRedraw = requestAnimationFrame(() => {
        geoRedraw = 0;
        state.geoRev++;
        if (!state.doc) return;
        refreshMapTitles();
        renderAllCharts();
        if (state.editor?.item?.spec?.view?.chart === 'map') renderPreview();
        window.dispatchEvent(new Event('mygcflow:stats-geo'));
    });
});

// Titre par défaut d'une carte par zones : le nom local du niveau
// (« départements ») et celui du pays arrivent avec le catalogue géo — les
// en-têtes, gardés d'un rendu à l'autre, sont relus.
function refreshMapTitles() {
    for (const item of activeDashboard().items) {
        if (item.spec.view.chart !== 'map' || item.spec.title) continue;
        const title = $('statsGrid').querySelector(cardSelector(item.spec.id) + ' .stats-card-title');
        if (title) title.textContent = title.title = chartTitle(item.spec);
    }
}

export function renderAllCharts() {
    if (!state.tokens) state.tokens = readTokens();
    state.deferred.clear();
    state.lazyObserver?.disconnect();
    state.lazyObserver ??= new IntersectionObserver((entries) => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const card = entry.target.closest('.stats-card');
            const item = card && activeDashboard().items.find((i) => i.spec.id === card.dataset.chartId);
            if (item) renderCard(item, card, activeDashboard());
        }
    }, { rootMargin: DEFER_MARGIN_PX + 'px' });
    const dashboard = activeDashboard();
    for (const item of dashboard.items) {
        const card = $('statsGrid').querySelector(cardSelector(item.spec.id));
        if (card) renderCard(item, card, dashboard);
    }
}

// Cartes différées dessinées d'office : export ou impression. Sans
// argument, toutes les cartes différées ; sinon une seule.
export function renderDeferred(onlyId = null) {
    const dashboard = activeDashboard();
    for (const id of [...state.deferred]) {
        if (onlyId && id !== onlyId) continue;
        const card = $('statsGrid').querySelector(cardSelector(id));
        const item = card && dashboard.items.find((i) => i.spec.id === id);
        if (item) renderCard(item, card, dashboard, { force: true });
    }
}

// Export : une carte « Chargement de la carte… » ne doit pas partir dans
// une image. On attend que plus aucune carte visée ne soit en chargement
// (prête, vide ou en erreur), borné pour ne pas pendre sur une requête
// bloquée — l'export se fait alors avec le placeholder.
const GEO_EXPORT_TIMEOUT_MS = 15000;

function mapZoneLoading(spec) {
    const entry = state.results.get(spec.id);
    return spec.view.chart === 'map' && entry?.result
        && zoneMapFor(entry.result, spec).loading === true;
}

export async function whenZoneMapsReady(specs) {
    const maps = specs.filter((s) => s?.view?.chart === 'map');
    if (!maps.length) return;
    const deadline = Date.now() + GEO_EXPORT_TIMEOUT_MS;
    while (maps.some(mapZoneLoading)) {
        const left = deadline - Date.now();
        if (left <= 0) return;
        await new Promise((resolve) => {
            let settled = false;
            let off;
            let timer;
            const finish = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                off?.();
                resolve();
            };
            off = addGeoListener(finish);
            timer = setTimeout(finish, left);
        });
    }
}

// Redimensionnement d'un graphique (fenêtre, carte) : ECharts suit la
// nouvelle taille ; un calendrier dont la taille de case change est redessiné
// — au cadre suivant, car le redessin change la hauteur de l'hôte et
// relancerait l'observateur pendant sa propre notification.
const resizedCalendars = new Set();

export function onHostsResized(entries) {
    for (const { target: host } of entries) {
        const drawn = host.dataset.calendarCell;
        const challengeWidth = host.dataset.challengeWidth;
        const mapSize = host.dataset.mapSize;
        if ((drawn !== undefined && Number(drawn) !== calendarCell(host.clientWidth))
            || (challengeWidth !== undefined && Number(challengeWidth) !== host.clientWidth)
            || (mapSize !== undefined && mapSize !== `${host.clientWidth}x${host.clientHeight}`)) {
            if (!resizedCalendars.size) requestAnimationFrame(redrawResizedCalendars);
            resizedCalendars.add(host);
            continue;
        }
        // Un observe() neuf rappelle aussitôt, même sans changement de taille.
        resizeIfNeeded(window.echarts.getInstanceByDom(host), host);
    }
}

function redrawResizedCalendars() {
    const hosts = [...resizedCalendars];
    resizedCalendars.clear();
    for (const host of hosts) {
        if (!host.isConnected) continue;
        if (host === $('statsEdPreview')) {
            renderPreview();
            continue;
        }
        const id = host.closest('.stats-card')?.dataset.chartId;
        const entry = id && state.results.get(id);
        if (entry?.result) state.charts.set(id, renderChartInto(host, entry.result, entry.spec));
    }
}

