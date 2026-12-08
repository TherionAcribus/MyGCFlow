// Vues « Étapes » / « Enrichir » de l'onglet Données de la page Parcours.
//
// En colonne étroite (panneau latéral, fenêtre < 992 px), une seule des deux
// zones s'affiche : la grille porte `data-view`, le CSS masque l'autre zone
// (ui_improvements.css, .parcours-data-grid). Empilées, les sections
// d'enrichissement (traces, GPS, itinéraires, geocaching.com) repoussaient
// les étapes sous la ligne de flottaison. En large, la barre est masquée et
// les deux zones restent côte à côte : changer de vue n'y a aucun effet.
//
// Tout chemin qui amène à une section d'enrichissement (offre de traces du
// GPS, bandeau « Compléter depuis geocaching.com », dépôt de traces) passe
// par `revealSection` ; tout chemin qui amène à une étape (clic sur la
// carte, panneau d'ajustement) par `show('stops')`.

const VIEWS = ['stops', 'enrich'];

export function createParcoursDataView() {
    const grid = () => document.getElementById('parcoursDataGrid');
    const tabs = () => [...document.querySelectorAll('#parcoursDataNav [data-parcours-view]')];

    function current() {
        return grid()?.dataset.view || 'stops';
    }

    function show(view) {
        if (!VIEWS.includes(view)) return;
        const box = grid();
        if (!box) return;
        box.dataset.view = view;
        for (const tab of tabs()) {
            const on = tab.dataset.parcoursView === view;
            tab.classList.toggle('active', on);
            tab.setAttribute('aria-selected', String(on));
            tab.tabIndex = on ? 0 : -1;
        }
    }

    // Section d'enrichissement (`tracks`, `gps`, `routing`, `labs`, `collect`)
    // ouverte et amenée en vue ; rendue pour qui veut la souligner.
    function revealSection(key, { block = 'nearest' } = {}) {
        show('enrich');
        const section = document.querySelector(`details[data-enrich-key="${key}"]`);
        if (!section) return null;
        section.open = true;
        section.scrollIntoView({ block, behavior: 'smooth' });
        return section;
    }

    function bind() {
        const nav = document.getElementById('parcoursDataNav');
        if (!nav || nav.dataset.bound) return;
        nav.dataset.bound = '1';
        nav.addEventListener('click', (event) => {
            const tab = event.target.closest('[data-parcours-view]');
            if (tab) show(tab.dataset.parcoursView);
        });
        // Flèches gauche / droite entre les deux onglets (motif ARIA tabs).
        nav.addEventListener('keydown', (event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            const list = tabs();
            const at = list.indexOf(event.target.closest('[data-parcours-view]'));
            if (at < 0) return;
            const next = list[(at + (event.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
            event.preventDefault();
            show(next.dataset.parcoursView);
            next.focus();
        });
        show(current());
    }

    return { bind, show, current, revealSection };
}
