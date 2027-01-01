// Accès rapide posé sur la carte en vue 3D (Parcours, « Mes Géocaches ») : chaque
// entrée ouvre l'onglet où vit réellement la famille de réglages, l'amène à
// l'écran et la signale ~2 s. C'est une navigation guidée, pas une duplication
// des contrôles — leurs ids et leur sauvegarde restent uniques.

const TARGETS = {
    map: {
        main: '#mainTabs a[href="#style"]', tab: 'a[href="#tabMap"]',
        target: 'parcours3dMapSettings',
    },
    camera: {
        main: '#mainTabs a[href="#animation"]', tab: '#cameraConfigTab',
        target: 'parcours3dSettings',
    },
    preview: {
        main: '#mainTabs a[href="#animation"]', tab: '#animationConfigTab',
        target: 'parcours3dPreviewSettings',
    },
    export: {
        main: '#mainTabs a[href="#animation"]', tab: '#recordingConfigTab',
        target: 'recordForcedImagesNotice',
    },
};

export function bindQuickTargets({ showTab, isActive }) {
    // Dernière navigation demandée : deux entrées cliquées à la suite ne
    // doivent pas flasher une cible depuis lors abandonnée.
    let sequence = 0;

    function show(name) {
        const spec = TARGETS[name];
        if (!spec) return;
        const seq = ++sequence;
        showTab(document.querySelector(spec.main));
        showTab(document.querySelector(spec.tab));
        // Fondu Bootstrap (~150 ms) : le déplacement et le flash attendent
        // que le panneau soit réellement visible.
        setTimeout(() => {
            if (!isActive() || seq !== sequence) return;
            const target = document.getElementById(spec.target);
            if (!target) return;
            target.scrollIntoView({ block: 'center' });
            target.classList.add('gc-control-flash');
            setTimeout(() => target.classList.remove('gc-control-flash'), 2000);
            const focusable = target.querySelector?.('select, input, button, [tabindex]');
            if (focusable) focusable.focus({ preventScroll: true });
            else {
                // Cible non interactive (notice de l'export) : le focus suit
                // quand même la navigation, sans entrer dans la tabulation.
                target.tabIndex = -1;
                target.focus({ preventScroll: true });
            }
        }, 250);
    }

    for (const item of document.querySelectorAll('[data-p3d-quick]')) {
        item.addEventListener('click', (event) => {
            // Clic souris seulement : au clavier, le focus reste sur la commande.
            if (event.detail > 0) event.currentTarget.blur();
            show(item.dataset.p3dQuick);
        });
    }
}
