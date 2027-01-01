// Sous-onglet Style › Cartons de la page Parcours (menu_cards_parcours.html) :
// contrôles reflétant le bloc `points.parcours_cards` du thème
// (parcours_cards.mjs) — contenu de chaque carton, apparence — et lecture
// du formulaire vers un objet normalisé. Un aperçu dessine le carton choisi
// (ouverture, journée, fin) dans une image aux proportions d'une vidéo, avec
// les vrais textes du parcours ouvert ; les cartes des designs dessinent un
// carton d'exemple avec les couleurs courantes (parcours_cards_draw.mjs).
//
// L'écriture dans le thème et le rafraîchissement de la carte sont injectés
// (commitCards) — pas d'import de parcours_data.js.
import { showConfirmation, t } from './notifications.js';
import {
    PARCOURS_CARDS_COLOR_SETS,
    cardAnchorY,
    cardAppearance,
    cardLines,
    cardShowsPhotos,
    cardsFromInfo,
    normalizeParcoursCards,
    parcoursCardsDefaults,
} from './parcours_cards.mjs';
import { cardLayout, drawCardBox } from './parcours_cards_draw.mjs';
import { infoTextContrastIssue } from './parcours_info_draw.mjs';
import { formatDay, formatKm, formatRange, stopsCountText } from './parcours_labels.mjs';

const el = (id) => document.getElementById(id);

// Largeur de carte (px CSS) que figure l'aperçu : les cartons y gardent la
// proportion qu'ils ont sur une carte de bureau.
const PREVIEW_FRAME_W = 1100;
// Vignettes des designs : plus serrées, pour rester lisibles.
const THUMB_FRAME_W = 520;

// deps : { getCards, getInfo, commitCards, previewLines(kind), cardsOn(),
//          showPlayback(), showOnMap(kind) }
// getCards() → réglages normalisés courants ; getInfo() → fiche des caches
// normalisée (couleurs reprises) ; commitCards(cards) écrit dans les surcharges du parcours ouvert (le thème sans parcours ouvert),
// resynchronise les contrôles et redessine ; previewLines(kind) → lignes
// réelles du parcours ouvert (cardLines) ou null ; cardsOn() → réglage de
// lecture « Nuit et carton » ; showPlayback() amène à ce réglage ;
// showOnMap(kind) ouvre l'aperçu en pause sur ce carton (false si
// impossible) ; cardHasPhotos(kind) → le parcours ouvert a-t-il une photo
// favorite pour ce carton (null sans parcours : cadres d'exemple).
export function createParcoursCardsUI(deps) {
    const BOOL_IDS = {
        open_title: 'parcoursCardsOpenTitle', open_dates: 'parcoursCardsOpenDates',
        open_stats: 'parcoursCardsOpenStats', open_photo: 'parcoursCardsOpenPhoto',
        day_title: 'parcoursCardsDayTitle', day_date: 'parcoursCardsDayDate', day_gap: 'parcoursCardsDayGap',
        day_weather: 'parcoursCardsDayWeather', day_sun: 'parcoursCardsDaySun',
        day_stats: 'parcoursCardsDayStats', day_photo: 'parcoursCardsDayPhoto',
        end_title: 'parcoursCardsEndTitle', end_dates: 'parcoursCardsEndDates', end_weather: 'parcoursCardsEndWeather',
        end_stats: 'parcoursCardsEndStats', end_photos: 'parcoursCardsEndPhotos',
        stats_steps: 'parcoursCardsStatsSteps', stats_km: 'parcoursCardsStatsKm', stats_days: 'parcoursCardsStatsDays',
        follow_info: 'parcoursCardsFollowInfo', title_accent: 'parcoursCardsTitleAccent', uppercase: 'parcoursCardsUppercase',
    };
    const VALUE_IDS = {
        open_text: 'parcoursCardsOpenText', end_text: 'parcoursCardsEndText',
        font: 'parcoursCardsFont', size: 'parcoursCardsSize', position: 'parcoursCardsPosition',
        text_color: 'parcoursCardsTextColor', background_color: 'parcoursCardsBackgroundColor',
        accent_color: 'parcoursCardsAccentColor', background_opacity: 'parcoursCardsBackgroundOpacity',
    };

    // Carton montré par l'aperçu (et visé par « Voir sur la carte »).
    let previewKind = 'open';

    function read(extra = {}) {
        const raw = {};
        for (const [key, id] of Object.entries(VALUE_IDS)) {
            const input = el(id);
            if (input) raw[key] = input.value;
        }
        for (const [key, id] of Object.entries(BOOL_IDS)) {
            const input = el(id);
            if (input) raw[key] = input.checked;
        }
        return normalizeParcoursCards({ ...raw, ...extra }, deps.getCards());
    }

    function commit(extra) {
        deps.commitCards(read(extra));
    }

    // Lignes d'exemple, mises en forme comme celles de la lecture.
    function sampleLines(kind, cards) {
        if (kind === 'day') {
            return cardLines('day', cards, {
                title: t('Jour ${n}', { n: 2 }),
                date: formatDay('2025-07-13'),
                gap: t('${n} jours plus tard', { n: 3 }),
                steps: stopsCountText(7),
                km: formatKm(12.4),
            });
        }
        return cardLines(kind, cards, {
            title: t('Mon parcours'),
            date: formatRange('2025-07-12', '2025-07-14'),
            steps: stopsCountText(18),
            km: formatKm(42.3),
            days: t('${n} journées', { n: 3 }),
        });
    }

    function previewText(kind, cards) {
        return deps.previewLines?.(kind) || sampleLines(kind, cards);
    }

    function sizeCanvas(canvas, fallbackW, fallbackH) {
        const ratio = window.devicePixelRatio || 1;
        const cssW = canvas.clientWidth || fallbackW;
        const cssH = canvas.clientHeight || fallbackH;
        canvas.width = Math.round(cssW * ratio);
        canvas.height = Math.round(cssH * ratio);
        return canvas.getContext('2d');
    }

    // Cadres gris à la place des photos : la mise en page se juge sans
    // attendre les images.
    function photoPlaceholders(ctx, ratio, kind, anchor, boxH) {
        const W = ctx.canvas.width;
        const H = ctx.canvas.height;
        const mosaic = kind === 'end';
        const gap = 22 * ratio;
        const count = mosaic ? 3 : 1;
        const h = mosaic ? Math.min(H * 0.2, (W * 0.86 - gap * 2) / 3) : Math.min(H * 0.32, (W * 0.5) / (4 / 3));
        const w = mosaic ? h : h * (4 / 3);
        const width = w * count + gap * (count - 1);
        const margin = 12 * ratio;
        const between = boxH ? 18 * ratio : 0;
        const groupH = h + 12 * ratio + between + boxH;
        const groupTop = Math.max(margin, Math.min(H - groupH - margin, H * (anchor + 0.06) - groupH / 2));
        const border = 6 * ratio;
        let x = W / 2 - width / 2;
        const y = groupTop + 6 * ratio;
        for (let i = 0; i < count; i++) {
            ctx.save();
            ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
            ctx.shadowBlur = 10 * ratio;
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(x - border, y - border, w + border * 2, h + border * 2);
            ctx.restore();
            ctx.fillStyle = '#b8c2cc';
            ctx.fillRect(x, y, w, h);
            x += w + gap;
        }
        return groupTop + h + 12 * ratio + between;
    }

    function drawPreview(cards, info) {
        const canvas = el('parcoursCardsPreview');
        if (!canvas) return;
        const ctx = sizeCanvas(canvas, 480, 270);
        if (!ctx) return;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const W = canvas.width;
        const H = canvas.height;
        const ratio = W / PREVIEW_FRAME_W;
        const look = cardAppearance(cards, info);
        const text = previewText(previewKind, cards);
        const pageFamily = getComputedStyle(document.body).fontFamily || null;
        const layout = cardLayout(ctx, text?.lines, look, { ratio, pageFamily, maxWidth: W * 0.92 });
        const margin = 12 * ratio;
        const anchor = cardAnchorY(look.position);
        const boxH = layout?.h || 0;
        let top = Math.max(margin, Math.min(H - boxH - margin, H * anchor - boxH / 2));
        const photos = cardShowsPhotos(previewKind, cards) && deps.cardHasPhotos?.(previewKind) !== false;
        if (photos) top = photoPlaceholders(ctx, ratio, previewKind, anchor, boxH);
        if (layout) drawCardBox(ctx, layout, W / 2, top, { width: W });
        const empty = el('parcoursCardsEmptyHint');
        if (empty) empty.hidden = !!text?.lines?.length;
    }

    // Cartes des designs : un carton d'exemple (titre et dates) à chaque
    // design, couleurs et police courantes ; celle du thème est enfoncée.
    function drawThumbs(cards) {
        const pageFamily = getComputedStyle(document.body).fontFamily || null;
        const lines = [t('Mon parcours'), formatRange('2025-07-12', '2025-07-14')];
        for (const button of document.querySelectorAll('#parcoursCards [data-cards-design]')) {
            const design = button.dataset.cardsDesign;
            button.setAttribute('aria-pressed', String(!cards.follow_info && design === cards.design));
            const canvas = button.querySelector('canvas');
            if (!canvas) continue;
            const ctx = sizeCanvas(canvas, 220, 96);
            if (!ctx) continue;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            const W = canvas.width;
            const look = cardAppearance({ ...cards, follow_info: false, design }, null);
            const layout = cardLayout(ctx, lines, look, { ratio: W / THUMB_FRAME_W, pageFamily, maxWidth: W * 0.92 });
            if (layout) drawCardBox(ctx, layout, W / 2, (canvas.height - layout.h) / 2, { width: W });
        }
    }

    function syncContrastHint(cards) {
        const hint = el('parcoursCardsContrastHint');
        if (!hint) return;
        const design = cards.design === 'banner' ? 'banner' : cards.design === 'text' ? 'text' : 'card';
        const issue = cards.follow_info ? null : infoTextContrastIssue({
            design,
            textColor: cards.text_color,
            backgroundColor: cards.background_color,
            backgroundOpacity: cards.background_opacity,
        });
        hint.hidden = !issue;
        if (!issue) return;
        const locale = document.documentElement.lang || undefined;
        const format = (value) => value.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
        const vars = { ratio: format(issue.ratio), threshold: format(issue.threshold) };
        if (issue.modes.length > 1) {
            hint.textContent = t('Contraste du texte faible sur fonds clairs et sombres (${ratio}:1 ; ${threshold}:1 recommandé). Augmentez l’opacité du fond ou choisissez une couleur plus lisible.', vars);
        } else if (issue.modes[0] === 'light') {
            hint.textContent = t('Contraste du texte faible sur fond clair (${ratio}:1 ; ${threshold}:1 recommandé). Augmentez l’opacité du fond ou choisissez une couleur plus lisible.', vars);
        } else {
            hint.textContent = t('Contraste du texte faible sur fond sombre (${ratio}:1 ; ${threshold}:1 recommandé). Augmentez l’opacité du fond ou choisissez une couleur plus lisible.', vars);
        }
    }

    // Reflète le thème dans les contrôles. N'écrit que le DOM.
    function sync() {
        if (!el('parcoursCards')) return;
        const cards = deps.getCards();
        const info = deps.getInfo();
        for (const [key, id] of Object.entries(VALUE_IDS)) {
            const input = el(id);
            // Ne pas réécrire un champ texte en cours de frappe : le curseur
            // sauterait en fin de ligne à chaque lettre.
            if (input && !(input.type === 'text' && document.activeElement === input)) input.value = String(cards[key]);
        }
        for (const [key, id] of Object.entries(BOOL_IDS)) {
            const input = el(id);
            if (input) input.checked = cards[key];
        }
        const opacity = el('parcoursCardsBackgroundOpacityValue');
        if (opacity) opacity.textContent = `${cards.background_opacity}%`;
        // Couleurs et police reprises de la fiche : les siennes sont sans
        // effet, grisées (leurs valeurs restent dans le thème).
        const own = el('parcoursCardsOwnLook');
        if (own) {
            own.disabled = cards.follow_info;
            own.classList.toggle('opacity-50', cards.follow_info);
        }
        const followHint = el('parcoursCardsFollowHint');
        if (followHint) followHint.hidden = !cards.follow_info;
        // Bandeau : le fond est l'accent, le texte s'y adapte.
        const banner = cards.design === 'banner';
        for (const id of ['parcoursCardsTextColor', 'parcoursCardsBackgroundColor']) {
            const input = el(id);
            if (input) input.disabled = banner;
        }
        const off = el('parcoursCardsOffAlert');
        if (off) off.hidden = deps.cardsOn?.() !== false;
        for (const button of document.querySelectorAll('#parcoursCards [data-cards-preview]')) {
            const pressed = button.dataset.cardsPreview === previewKind;
            button.classList.toggle('active', pressed);
            button.setAttribute('aria-pressed', String(pressed));
        }
        syncContrastHint(cards);
        drawThumbs(cards);
        drawPreview(cards, info);
    }

    function bind() {
        if (!el('parcoursCards')) return;
        for (const id of [...Object.values(VALUE_IDS), ...Object.values(BOOL_IDS)]) {
            if (id === 'parcoursCardsFollowInfo') continue;
            el(id)?.addEventListener('change', () => commit());
        }
        // Suivis pendant la frappe, le glisser et le nuancier.
        for (const id of ['parcoursCardsOpenText', 'parcoursCardsEndText', 'parcoursCardsSize', 'parcoursCardsBackgroundOpacity',
            'parcoursCardsTextColor', 'parcoursCardsBackgroundColor', 'parcoursCardsAccentColor']) {
            el(id)?.addEventListener('input', () => commit());
        }
        // Valeur bornée ou nettoyée réaffichée à la sortie du champ.
        for (const id of ['parcoursCardsSize', 'parcoursCardsOpenText', 'parcoursCardsEndText']) el(id)?.addEventListener('blur', sync);
        // Reprendre la fiche, ou partir de son apparence actuelle : couper
        // l'interrupteur ne change rien à l'image.
        el('parcoursCardsFollowInfo')?.addEventListener('change', () => {
            const cards = read();
            if (el('parcoursCardsFollowInfo').checked) deps.commitCards(normalizeParcoursCards({ follow_info: true }, cards));
            else deps.commitCards(cardsFromInfo(cards, deps.getInfo()));
        });
        for (const button of document.querySelectorAll('#parcoursCards [data-cards-design]')) {
            button.addEventListener('click', () => commit({ design: button.dataset.cardsDesign }));
        }
        for (const button of document.querySelectorAll('#parcoursCards [data-cards-colors]')) {
            button.addEventListener('click', () => {
                const set = PARCOURS_CARDS_COLOR_SETS[button.dataset.cardsColors];
                if (set) deps.commitCards(normalizeParcoursCards(set, deps.getCards()));
            });
        }
        for (const button of document.querySelectorAll('#parcoursCards [data-cards-preview]')) {
            button.addEventListener('click', () => {
                previewKind = button.dataset.cardsPreview;
                sync();
            });
        }
        el('btnParcoursCardsShow')?.addEventListener('click', () => deps.showOnMap?.(previewKind));
        el('btnParcoursCardsPlayback')?.addEventListener('click', () => deps.showPlayback?.());
        el('parcoursCardsReset')?.addEventListener('click', () => {
            showConfirmation(
                t('Remettre tous les réglages des cartons par défaut ?'),
                t('Réinitialiser'),
                () => deps.commitCards(normalizeParcoursCards(parcoursCardsDefaults())),
                null,
                { confirmText: t('Réinitialiser'), danger: true },
            );
        });
        // Canevas redessinés quand l'onglet devient visible (taille inconnue
        // tant qu'il est masqué), quand les polices arrivent et quand la
        // largeur du panneau ou la taille de l'aperçu (bornée par la hauteur
        // de la fenêtre) change.
        document.querySelector('a[href="#tabParcoursCards"]')?.addEventListener('shown.bs.tab', sync);
        document.fonts?.ready?.then(() => sync());
        const root = el('parcoursCards');
        if (root && typeof ResizeObserver === 'function') {
            let lastWidth = 0;
            let frame = 0;
            new ResizeObserver(([entry]) => {
                const width = Math.round(entry.contentRect.width);
                if (!width || width === lastWidth) return;
                lastWidth = width;
                cancelAnimationFrame(frame);
                frame = requestAnimationFrame(sync);
            }).observe(root);
        }
        const canvas = el('parcoursCardsPreview');
        if (canvas && root && typeof ResizeObserver === 'function') {
            let lastSize = '';
            let frame = 0;
            new ResizeObserver(([entry]) => {
                const size = `${Math.round(entry.contentRect.width)}x${Math.round(entry.contentRect.height)}`;
                if (!entry.contentRect.width || size === lastSize) return;
                lastSize = size;
                cancelAnimationFrame(frame);
                frame = requestAnimationFrame(() => drawPreview(deps.getCards(), deps.getInfo()));
            }).observe(canvas);
        }
        // Panneau large : l'aperçu reste collé sous la barre des onglets
        // (#panelToolbar, collante elle aussi, de hauteur variable).
        const toolbar = document.getElementById('panelToolbar');
        if (root && toolbar) {
            const place = () => root.style.setProperty('--parcours-cards-sticky-top', `${toolbar.offsetHeight}px`);
            place();
            if (typeof ResizeObserver === 'function') new ResizeObserver(place).observe(toolbar);
        }
        sync();
    }

    return { bind, sync };
}
