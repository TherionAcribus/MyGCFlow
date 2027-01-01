// Accès au globe (prototype /proto/globe) depuis « Mes Géocaches » : sélecteur
// 2D / 3D de la barre d'outils. Le globe est une autre page : le quitter
// pendant une lecture ou un enregistrement les perdrait, le sélecteur est donc
// désactivé tant qu'ils durent, comme celui de la page Parcours.

const group = document.getElementById('mainViewSwitch');
const bar = document.getElementById('controlBar');
const busy = () => bar?.getAttribute('data-playback-state') === 'running';

function sync() {
    group.classList.toggle('is-playback-disabled', busy());
    for (const button of group.querySelectorAll('button')) button.setAttribute('aria-disabled', String(busy()));
}

if (group) {
    group.querySelector('[data-open-globe]').addEventListener('click', () => {
        if (!busy()) window.location.assign('/proto/globe');
    });
    if (bar) new MutationObserver(sync).observe(bar, { attributes: true, attributeFilter: ['data-playback-state'] });
    sync();
}
