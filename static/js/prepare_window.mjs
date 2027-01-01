// Fenêtre « Préparation du survol 3D » : la caméra est rejouée à vide, pose par
// pose, en attendant chaque fois que la carte soit au repos ; la lecture retrouve
// ensuite ses tuiles en mémoire. Partagée entre le Parcours (parcours_3d.js) et
// « Mes Géocaches » (globe3d.js), qui fournissent les poses.

const SLOW_MS = 10_000;

const make = (tag, name, text = '') => {
    const node = document.createElement(tag);
    node.className = name;
    if (text) node.textContent = text;
    return node;
};

// `phases` : [{ id, label, line }], étapes annoncées avant le chargement des
// cartes (dernière phase). Jusqu'à `ready()`, la barre est indéterminée et
// « Démarrer maintenant » désactivé.
export function openPrepareWindow(host, t, phases = []) {
    let wake = null;
    let stopped = null;
    let phase = null;
    let startedAt = 0;
    let slowTimer = 0;
    const woken = new Promise((resolve) => { wake = resolve; });

    const overlay = make('div', 'parcours-3d-prepare');
    overlay.setAttribute('role', 'status');
    const steps = make('ul', 'parcours-3d-prepare-steps');
    const items = phases.map(({ id, label }) => {
        const item = make('li', 'parcours-3d-prepare-step');
        item.dataset.phase = id;
        const marker = make('span', 'parcours-3d-prepare-step-marker');
        marker.setAttribute('aria-hidden', 'true');
        item.append(marker, make('span', '', label));
        steps.append(item);
        return item;
    });
    steps.hidden = !phases.length;
    const bar = make('div', 'parcours-3d-prepare-bar');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', t('Préparation du survol 3D'));
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    const fill = make('div', 'parcours-3d-prepare-fill indeterminate');
    bar.append(fill);
    const line = make('div', 'parcours-3d-prepare-line');
    const time = make('div', 'parcours-3d-prepare-time');
    time.hidden = true;
    const note = make('div', 'parcours-3d-prepare-note', t('Le réseau semble lent, le chargement continue.'));
    note.hidden = true;
    const actions = make('div', 'parcours-3d-prepare-actions');
    const skip = make('button', 'btn btn-sm btn-light parcours-3d-prepare-skip', t('Démarrer maintenant'));
    const abort = make('button', 'btn btn-sm btn-outline-light parcours-3d-prepare-abort', t('Annuler'));
    skip.type = 'button';
    abort.type = 'button';
    skip.disabled = true;
    actions.append(skip, abort);
    overlay.append(make('div', 'parcours-3d-prepare-title', t('Préparation du survol 3D')), steps, bar, line, time, note, actions);
    host?.append(overlay);

    const stop = (how = 'abort') => { stopped ||= how; wake(); };
    skip.addEventListener('click', () => stop('skip'));
    abort.addEventListener('click', () => stop('abort'));

    const slow = () => { note.hidden = false; };
    // Attente réseau d'une phase : signalée comme lente au-delà de 10 s.
    const watchSlow = (on) => {
        clearTimeout(slowTimer);
        if (on) slowTimer = setTimeout(slow, SLOW_MS);
    };

    function setPhase(id) {
        phase = id;
        const current = phases.findIndex((p) => p.id === id);
        items.forEach((item, index) => {
            item.classList.toggle('is-done', index < current);
            item.classList.toggle('is-current', index === current);
            if (index === current) item.setAttribute('aria-current', 'step');
            else item.removeAttribute('aria-current');
        });
        line.textContent = phases[current]?.line || '';
    }

    // Progression et temps restant, estimé sur le rythme constaté pendant le
    // chargement des cartes seulement : grossier au début, de plus en plus juste.
    function progress(done, total) {
        const percent = total ? Math.round((done / total) * 100) : 100;
        fill.style.width = `${percent}%`;
        bar.setAttribute('aria-valuenow', String(percent));
        line.textContent = t('${percent} %', { percent });
        const left = done > 1 && done < total
            ? Math.max(1, Math.ceil(((performance.now() - startedAt) / 1000 / done) * (total - done)))
            : 0;
        time.hidden = !left;
        if (left > 90) time.textContent = t('Encore environ ${left} minutes', { left: Math.round(left / 60) });
        else if (left > 1) time.textContent = t('Encore environ ${left} secondes', { left });
        else time.textContent = left ? t('Encore environ une seconde') : '';
    }

    // Visite les poses : `show(pose)` place la carte, `whenIdle(ms)` l'attend,
    // `alive()` dit si la vue existe encore. Rend { done, timeouts }.
    async function visit(poses, { show, whenIdle, idleMs, alive }) {
        startedAt = performance.now();
        watchSlow(false);
        fill.classList.remove('indeterminate');
        skip.disabled = false;
        progress(0, poses.length);
        let done = 0;
        let timeouts = 0;
        let inARow = 0;
        for (const pose of poses) {
            if (!alive() || stopped) break;
            show(pose);
            // Interrompue par un arrêt : une carte détruite laisserait sinon
            // courir le délai à chaque pose.
            const idle = await Promise.race([whenIdle(idleMs), woken]);
            if (!alive() || stopped) break;
            inARow = idle === true ? 0 : inARow + 1;
            if (idle !== true) timeouts += 1;
            // Un délai dépassé peut être un accident ; deux de suite décrivent
            // un réseau qui ne suit pas. Le message reste ensuite visible.
            if (inARow >= 2) slow();
            done += 1;
            progress(done, poses.length);
        }
        return { done, timeouts };
    }

    return {
        setPhase, watchSlow, visit, stop, woken,
        get stopped() { return stopped; },
        get phase() { return phase; },
        close() {
            watchSlow(false);
            overlay.remove();
        },
    };
}
