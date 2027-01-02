// Réglages du globe de « Mes Géocaches » : mêmes blocs, mêmes ids et même place
// que ceux de la vue 3D du Parcours (Animation, Style › Cartes), pour
// les seuls réglages qui ont un effet ici. Préférence globale `globe3d`.

import { showBsTab } from './ui_bootstrap.js';
import {
    GLOBE_AMBIANCE_KEYS, GLOBE_CAMERA_KEYS, GLOBE_DEFAULTS, GLOBE_PRESETS, globePresetOf,
} from './globe_camera.mjs';
import { bindQuickTargets } from './quick_targets.mjs';
import { makeDebouncedSettingsSaver } from './settings_api.mjs';

const el = (id) => document.getElementById(id);

const CONTROLS = Object.freeze({
    pitch: 'p3dPitch', orientation: 'p3dOrientation', smoothness: 'p3dSmoothness',
    terrain: 'p3dTerrain', exaggeration: 'p3dExaggeration', hillshade: 'p3dHillshade', sky: 'p3dSky', prepare: 'p3dPrepare', hold_tiles: 'p3dHoldTiles',
});
// Blocs affichés en vue 3D seulement.
const BLOCKS_3D = ['parcours3dSettings', 'parcours3dPreviewSettings', 'parcours3dMapSettings', 'parcours3dQuick'];

const save = makeDebouncedSettingsSaver(500);
// Seule vérité du module : window.userSettings est remplacé à chaque réponse du
// serveur, qui peut précéder un réglage plus récent.
let values = null;

export function globeSettings() {
    values ||= { ...GLOBE_DEFAULTS, ...window.userSettings?.globe3d };
    return values;
}

function show() {
    const current = globeSettings();
    for (const [key, id] of Object.entries(CONTROLS)) {
        const input = el(id);
        if (input.type === 'checkbox') input.checked = current[key];
        else input.value = String(current[key]);
    }
    el('p3dPitchOut').textContent = `${current.pitch}°`;
    const neutral = current.exaggeration === 1;
    el('p3dExaggerationOut').textContent = `× ${current.exaggeration.toFixed(1)}`;
    el('p3dExaggeration').disabled = !current.terrain;
    el('btnP3dExaggerationReset').disabled = !current.terrain || neutral;
    el('p3dExaggerationOffHint').hidden = current.terrain;
    // Exactement à ×1, le repère se peindrait sur le pouce du curseur.
    document.querySelector('.p3d-range-tick').hidden = neutral;
    const match = globePresetOf(current);
    for (const button of document.querySelectorAll('[data-p3d-preset]')) {
        const pressed = button.dataset.p3dPreset === match;
        button.classList.toggle('active', pressed);
        button.setAttribute('aria-pressed', String(pressed));
    }
    el('p3dPresetCustom').hidden = match !== null;
}

export function showGlobeBlocks(active) {
    for (const id of BLOCKS_3D) el(id).hidden = !active;
}

// `onChange` : les réglages ont changé, la carte suit.
export function bindGlobeSettings({ onChange, isActive }) {
    const apply = (patch) => {
        values = { ...globeSettings(), ...patch };
        show();
        if (window.userSettings) window.userSettings.globe3d = { ...values };
        void save({ globe3d: { ...values } });
        onChange();
    };
    for (const [key, id] of Object.entries(CONTROLS)) {
        const input = el(id);
        input.addEventListener(input.type === 'range' ? 'input' : 'change', () => {
            apply({ [key]: input.type === 'checkbox' ? input.checked : input.type === 'range' ? Number(input.value) : input.value });
        });
    }
    const onClick = (target, patch) => target.addEventListener('click', (event) => {
        // Clic souris seulement : au clavier, le focus reste sur la commande.
        if (event.detail > 0) event.currentTarget.blur();
        apply(patch);
    });
    const factory = (keys) => Object.fromEntries(keys.map((key) => [key, GLOBE_DEFAULTS[key]]));
    for (const button of document.querySelectorAll('[data-p3d-preset]')) onClick(button, GLOBE_PRESETS[button.dataset.p3dPreset]);
    onClick(el('btnP3dCameraReset'), factory(GLOBE_CAMERA_KEYS));
    onClick(el('btnP3dAmbianceReset'), factory(GLOBE_AMBIANCE_KEYS));
    onClick(el('btnP3dExaggerationReset'), { exaggeration: 1 });
    bindQuickTargets({ showTab: showBsTab, isActive });
    show();
}
