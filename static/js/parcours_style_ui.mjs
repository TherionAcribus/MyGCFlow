// Panneau « Style du parcours » (carte Étapes, onglet Données) : contrôles
// reflétant le bloc `points.parcours_style` du thème (parcours_style.mjs) —
// apparence (pastilles numérotées, ou points du thème en icônes / en
// vectoriel : rendu + `point.mode`), numéros, coloriage (nature/journée/
// couleurs par nature), palette des journées, comportement pendant la lecture, mise en avant des PF
// donnés et des DNF (avec aperçu animé), plan et trait (couleur unique,
// par journée ou par mode de transport) — et lecture du
// formulaire vers un objet de style normalisé. L'écriture dans le thème et
// le rafraîchissement du plan sont injectés (commitStyle) — pas d'import de
// parcours_data.js.
import { t } from './notifications.js';
import { createEmphasisPreview } from './parcours_emphasis_preview.mjs';
import {
    PARCOURS_EMPHASIS_KINDS,
    PARCOURS_PALETTE_SIZE,
    PARCOURS_TRAVEL_MODES,
    nextPaletteColor,
    normalizeParcoursStyle,
    parcoursStyleDefaults,
} from './parcours_style.mjs';

const el = (id) => document.getElementById(id);

// deps : { getStyle, commitStyle, renderTheme, getPointMode, setPointMode, showBsTab }
// getStyle() → style parcours normalisé courant ; commitStyle(style) écrit
// dans le thème, resynchronise les contrôles et redessine. getPointMode() /
// setPointMode(mode) : graphisme des points du thème ('icone' ou
// 'vectoriel'). showBsTab active un onglet Bootstrap (navigation vers les
// réglages d'ailleurs).
export function createParcoursStyleUI(deps) {
    // Apparence choisie : « stops » (pastilles), sinon points du thème en
    // « icons » ou en « vector » selon le graphisme des points.
    function currentLook(style = deps.getStyle()) {
        if (style.render !== deps.renderTheme) return 'stops';
        return deps.getPointMode?.() === 'icone' ? 'icons' : 'vector';
    }

    function lookInputs() {
        return [...document.querySelectorAll('input[name="parcoursLook"]')];
    }

    function styleColorIds() {
        return {
            find: 'parcoursStyleColorFind', lab: 'parcoursStyleColorLab', dnf: 'parcoursStyleColorDnf',
            place: 'parcoursStyleColorPlace', base: 'parcoursStyleColorBase',
        };
    }

    function modeColorInputs() {
        return [...document.querySelectorAll('#parcoursStyleModeColors [data-mode-color]')];
    }

    // Mise en avant (bloc `emphasis`) : contrôles `data-emph` (catégorie) /
    // `data-emph-field` (champ). La durée s'affiche en secondes, se range en
    // quanta (dixièmes de seconde).
    function emphasisInputs(kind) {
        return [...document.querySelectorAll(`[data-emph="${kind}"][data-emph-field]`)];
    }

    function readEmphasis() {
        const out = {};
        for (const kind of PARCOURS_EMPHASIS_KINDS) {
            const entry = {};
            for (const input of emphasisInputs(kind)) {
                const field = input.dataset.emphField;
                if (input.type === 'checkbox') entry[field] = input.checked;
                else if (input.value === '') continue;
                else if (field === 'duration') entry[field] = Math.round(Number(input.value) * 10);
                else entry[field] = input.value;
            }
            out[kind] = entry;
        }
        return out;
    }

    function syncEmphasis(style) {
        const themed = style.render === deps.renderTheme;
        for (const kind of PARCOURS_EMPHASIS_KINDS) {
            const entry = style.emphasis[kind];
            for (const input of emphasisInputs(kind)) {
                const field = input.dataset.emphField;
                if (input.type === 'checkbox') input.checked = !!entry[field];
                else if (field === 'duration') input.value = (entry.duration / 10).toFixed(1);
                else input.value = String(entry[field]);
                // Champs sans effet : symbole sans marque, durée et intensité
                // sans effet, agrandissement en points du thème.
                if (field === 'symbol') input.disabled = !entry.mark;
                else if (field === 'duration' || field === 'intensity') input.disabled = entry.effect === 'none';
                else if (field === 'grow') input.disabled = themed;
            }
            const block = document.querySelector(`[data-emph-block="${kind}"]`);
            const grow = block?.querySelector('[data-emph-value="grow"]');
            if (grow) grow.textContent = entry.grow ? `+${entry.grow} %` : '';
            previews.get(kind)?.refresh();
        }
    }

    // Aperçus animés, un par catégorie (créés au premier bind).
    const previews = new Map();

    function readStyleUI() {
        const value = (id) => el(id)?.value;
        return normalizeParcoursStyle({
            numbers: value('parcoursStyleNumbers'),
            color_by: value('parcoursStyleColorBy'),
            trail_color_by: value('parcoursStyleTrailColorBy'),
            mode_colors: Object.fromEntries(modeColorInputs().map((input) => [input.dataset.modeColor, input.value])),
            day_palette: paletteInputs().map((input) => input.value),
            play_current: el('parcoursStylePlayCurrent') ? el('parcoursStylePlayCurrent').checked : undefined,
            play_past: value('parcoursStylePlayPast'),
            play_preview: el('parcoursStylePlayPreview') ? el('parcoursStylePlayPreview').checked : undefined,
            emphasis: readEmphasis(),
            size: value('parcoursStyleSize'),
            colors: Object.fromEntries(Object.entries(styleColorIds()).map(([kind, id]) => [kind, value(id)])),
            plan_line: value('parcoursStylePlanLine'),
            trail_color: value('parcoursStyleTrailColor'),
            trail_width: value('parcoursStyleTrailWidth'),
            trail_opacity: value('parcoursStyleTrailOpacity'),
        }, deps.getStyle());
    }

    // Reflète le thème dans les contrôles. N'écrit que le DOM (même contrat que
    // syncPointOptionsUI, qui l'appelle au chargement d'un thème).
    function sync() {
        const numbers = el('parcoursStyleNumbers');
        if (!numbers) return;
        const style = deps.getStyle();
        const set = (id, value) => {
            const input = el(id);
            if (input) input.value = String(value);
        };
        numbers.value = style.numbers;
        const look = currentLook(style);
        for (const input of lookInputs()) input.checked = input.value === look;
        set('parcoursStyleSize', style.size);
        set('parcoursStyleColorBy', style.color_by);
        // Couleurs par nature des étapes comptées : utiles en mode « par nature »
        // seulement (lieux et bases gardent toujours la leur).
        for (const box of document.querySelectorAll('#parcoursStopsCard [data-kind-color]')) {
            box.hidden = style.color_by !== 'kind';
        }
        // Palette des journées : montrée dès qu'elle sert (étapes ou trait).
        const palette = el('parcoursStyleDayPalette');
        if (palette) palette.hidden = style.color_by !== 'day' && style.trail_color_by !== 'day';
        syncPaletteInputs(style.day_palette);
        set('parcoursStyleTrailColorBy', style.trail_color_by);
        // Couleur unique : sert seule, et pour la nuit en couleur par mode.
        const trailColor = el('parcoursStyleTrailColor');
        if (trailColor) {
            trailColor.disabled = style.trail_color_by === 'day';
            const label = style.trail_color_by === 'mode' ? t('Couleur du trait la nuit') : t('Couleur du trait');
            trailColor.title = label;
            trailColor.setAttribute('aria-label', label);
        }
        const modeColors = el('parcoursStyleModeColors');
        if (modeColors) modeColors.hidden = style.trail_color_by !== 'mode';
        for (const input of modeColorInputs()) {
            if (PARCOURS_TRAVEL_MODES.includes(input.dataset.modeColor)) input.value = style.mode_colors[input.dataset.modeColor];
        }
        // Pendant la lecture : atténuation et aperçu en rendu « pastilles » seulement.
        const themed = style.render === deps.renderTheme;
        const playCurrent = el('parcoursStylePlayCurrent');
        if (playCurrent) playCurrent.checked = style.play_current;
        set('parcoursStylePlayPast', style.play_past);
        const playPreview = el('parcoursStylePlayPreview');
        if (playPreview) playPreview.checked = style.play_preview;
        for (const id of ['parcoursStylePlayPast', 'parcoursStylePlayPreview']) {
            const input = el(id);
            if (input) input.disabled = themed;
        }
        // Pastilles : points du thème masqués, leur graphisme (icône,
        // vectoriel, apparition, persistance) ne se voit pas — ses réglages
        // aussi. Hors pastilles, taille et couleur ne règlent que le numéro.
        const points = el('parcoursLookPoints');
        if (points) points.hidden = !themed;
        for (const text of document.querySelectorAll('#parcoursStopsCard [data-look-text]')) {
            text.hidden = (text.dataset.lookText === 'points') !== themed;
        }
        syncEmphasis(style);
        for (const [kind, id] of Object.entries(styleColorIds())) set(id, style.colors[kind]);
        set('parcoursStylePlanLine', style.plan_line);
        set('parcoursStyleTrailColor', style.trail_color);
        set('parcoursStyleTrailWidth', style.trail_width);
        set('parcoursStyleTrailOpacity', style.trail_opacity);
        const opacityValue = el('parcoursStyleTrailOpacityValue');
        if (opacityValue) opacityValue.textContent = `${style.trail_opacity}%`;
    }

    // Cases de la palette des journées : une par couleur, refaites quand leur
    // nombre change (thème chargé, ajout, retrait), sinon seulement mises à jour.
    function paletteInputs() {
        return [...(el('parcoursStyleDayPalette')?.querySelectorAll('.parcours-day-swatches input') || [])];
    }

    function syncPaletteInputs(colors) {
        const box = el('parcoursStyleDayPalette')?.querySelector('.parcours-day-swatches');
        if (!box) return;
        let inputs = paletteInputs();
        if (inputs.length !== colors.length) {
            box.replaceChildren();
            inputs = colors.map((_, i) => {
                const input = document.createElement('input');
                input.type = 'color';
                input.className = 'form-control form-control-color';
                const label = t('Couleur de la journée ${n}', { n: i + 1 });
                input.title = label;
                input.setAttribute('aria-label', label);
                input.addEventListener('change', () => deps.commitStyle(readStyleUI()));
                box.append(input);
                return input;
            });
        }
        colors.forEach((value, i) => { inputs[i].value = value; });
        const add = el('btnParcoursPaletteAdd');
        if (add) add.disabled = colors.length >= PARCOURS_PALETTE_SIZE[1];
        const remove = el('btnParcoursPaletteRemove');
        if (remove) remove.disabled = colors.length <= PARCOURS_PALETTE_SIZE[0];
    }

    function bind() {
        const commit = () => deps.commitStyle(readStyleUI());
        for (const id of ['parcoursStyleNumbers', 'parcoursStyleColorBy', 'parcoursStyleTrailColorBy',
            'parcoursStylePlayCurrent', 'parcoursStylePlayPast', 'parcoursStylePlayPreview',
            'parcoursStyleSize', 'parcoursStylePlanLine',
            'parcoursStyleTrailColor', 'parcoursStyleTrailWidth', ...Object.values(styleColorIds())]) {
            el(id)?.addEventListener('change', commit);
        }
        for (const input of modeColorInputs()) input.addEventListener('change', commit);
        for (const kind of PARCOURS_EMPHASIS_KINDS) {
            for (const input of emphasisInputs(kind)) {
                input.addEventListener('change', commit);
                // Agrandissement : suivi pendant le glisser ; durée bornée
                // réaffichée à la sortie du champ.
                if (input.type === 'range') input.addEventListener('input', commit);
                if (input.dataset.emphField === 'duration') input.addEventListener('blur', sync);
            }
            const canvas = document.querySelector(`[data-emph-preview="${kind}"]`);
            if (canvas && !previews.has(kind)) {
                previews.set(kind, createEmphasisPreview(canvas, kind, {
                    getStyle: deps.getStyle,
                    renderTheme: deps.renderTheme,
                    reducedMotion: () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
                }));
            }
        }
        el('btnParcoursModeColorsReset')?.addEventListener('click', () => {
            deps.commitStyle(normalizeParcoursStyle({ mode_colors: parcoursStyleDefaults().mode_colors }, deps.getStyle()));
        });
        // Valeur bornée réaffichée à la sortie du champ (25 → 18).
        for (const id of ['parcoursStyleSize', 'parcoursStyleTrailWidth']) {
            el(id)?.addEventListener('blur', sync);
        }
        // Opacité : suivie pendant le glisser.
        el('parcoursStyleTrailOpacity')?.addEventListener('input', commit);
        // Palette : une case de plus (couleur proposée), la dernière en moins,
        // retour aux couleurs par défaut.
        const setPalette = (colors) => deps.commitStyle(normalizeParcoursStyle({ day_palette: colors }, deps.getStyle()));
        el('btnParcoursPaletteAdd')?.addEventListener('click', () => {
            const colors = deps.getStyle().day_palette;
            if (colors.length < PARCOURS_PALETTE_SIZE[1]) setPalette([...colors, nextPaletteColor(colors)]);
        });
        el('btnParcoursPaletteRemove')?.addEventListener('click', () => {
            const colors = deps.getStyle().day_palette;
            if (colors.length > PARCOURS_PALETTE_SIZE[0]) setPalette(colors.slice(0, -1));
        });
        el('btnParcoursPaletteReset')?.addEventListener('click', () => setPalette(parcoursStyleDefaults().day_palette));
        el('btnParcoursStyleColorsReset')?.addEventListener('click', () => {
            deps.commitStyle(normalizeParcoursStyle({ colors: parcoursStyleDefaults().colors }, deps.getStyle()));
        });
        // Apparence : icônes et vectoriel passent d'abord le graphisme des
        // points du thème, puis le rendu (le commit relit les deux).
        for (const input of lookInputs()) {
            input.addEventListener('change', () => {
                if (!input.checked) return;
                if (input.value !== 'stops') deps.setPointMode?.(input.value === 'icons' ? 'icone' : 'vectoriel');
                const render = input.value === 'stops' ? 'stops' : deps.renderTheme;
                deps.commitStyle(normalizeParcoursStyle({ render }, deps.getStyle()));
            });
        }
        // Lien de navigation vers la case « Trajets estimés en pointillés »,
        // qui vit dans Animation › Rythme (portée parcours — on ne la déplace
        // pas dans cette carte, de portée thème) : onglet Animation, sous-
        // onglet Rythme, puis la case est amenée dans le viewport, focalisée
        // et signalée ~2 s (le focus rend le repère utile au clavier aussi).
        el('btnParcoursEstimatedDashedGo')?.addEventListener('click', () => {
            deps.showBsTab?.(document.querySelector('#mainTabs a[href="#animation"]'));
            deps.showBsTab?.(document.getElementById('animationConfigTab'));
            // Le fondu des panneaux Bootstrap dure ~150 ms : le scroll et le
            // flash attendent que la case soit réellement visible.
            setTimeout(() => {
                const box = el('parcoursEstimatedDashed');
                if (!box) return;
                box.scrollIntoView({ block: 'center' });
                box.focus({ preventScroll: true });
                const label = box.closest('label');
                if (!label) return;
                label.classList.add('gc-control-flash');
                setTimeout(() => label.classList.remove('gc-control-flash'), 2000);
            }, 250);
        });
        sync();
    }

    function previewsSnapshot() {
        return Object.fromEntries([...previews].map(([kind, preview]) => [kind, preview.snapshot()]));
    }

    return { bind, sync, previewsSnapshot };
}
