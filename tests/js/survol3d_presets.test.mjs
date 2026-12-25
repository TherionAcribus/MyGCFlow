// Préréglages de la caméra 3D (static/js/survol3d_presets.mjs) : valeurs
// posées, état « Personnalisé » dérivé des valeurs, replis des clés absentes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    AMBIANCE_KEYS, CAMERA_KEYS, CAMERA_PRESETS, CAMERA_PRESET_ORDER, CAMERA_SETTING_DEFAULTS, cameraPresetOf, cameraSettingValues,
} from '../../static/js/survol3d_presets.mjs';

test('caméra et ambiance partitionnent les clés des recettes', () => {
    // Les deux familles des actions « Valeurs d'usine » couvrent exactement
    // les clés des recettes, sans recouvrement — ni le fond ni le globe,
    // hors recettes.
    assert.deepEqual([...CAMERA_KEYS, ...AMBIANCE_KEYS].sort(), Object.keys(CAMERA_SETTING_DEFAULTS).sort());
    assert.equal(CAMERA_KEYS.filter((key) => AMBIANCE_KEYS.includes(key)).length, 0);
});

test('les cinq préréglages sont reconnus sur leurs valeurs exactes', () => {
    for (const name of CAMERA_PRESET_ORDER) {
        assert.equal(cameraPresetOf(CAMERA_PRESETS[name]), name);
    }
});

test('cinéma porte les défauts : une préférence vide est en cinéma', () => {
    assert.equal(cameraPresetOf({}), 'cinema');
    assert.equal(cameraPresetOf(null), 'cinema');
    // « Réinitialiser » revient donc sur le préréglage Cinéma.
    assert.deepEqual({ ...CAMERA_PRESETS.cinema }, { ...CAMERA_SETTING_DEFAULTS });
});

test('les préréglages se distinguent tous par au moins un réglage', () => {
    for (const a of CAMERA_PRESET_ORDER) {
        for (const b of CAMERA_PRESET_ORDER) {
            if (a === b) continue;
            assert.notDeepEqual(CAMERA_PRESETS[a], CAMERA_PRESETS[b]);
        }
    }
});

test('un écart sur un seul réglage donne un style personnalisé', () => {
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, pitch: 50 }), null);
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, zoom: 16 }), null);
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, auto_zoom: false }), null);
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, orientation: 'north' }), null);
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, smoothness: 'gentle' }), null);
});

test("la dérivation porte sur l'ambiance comme sur la caméra", () => {
    // Une ambiance écartée du préréglage donne « Personnalisé » — la recette
    // est complète, pas seulement la caméra.
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, hillshade: true }), null);
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, lighting: false }), null);
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, terrain: false }), null);
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, exaggeration: 2 }), null);
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, sky: false }), null);
    // L'exagération tolère les flottants du curseur (pas de 0,1).
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, exaggeration: 1 + 1e-9 }), 'cinema');
    // Le fond de carte et le globe ne participent pas : hors recette.
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.cinema, basemap: 'ign-photo', globe: true }), 'cinema');
});

test('les préréglages historiques conservent la douceur qui existait avant le réglage', () => {
    // Avant l'introduction des niveaux, toutes les recettes utilisaient les
    // constantes devenues « équilibrées » : cliquer Balade ou Panorama ne
    // doit pas changer silencieusement le mouvement qu'ils avaient.
    for (const name of ['balade', 'cinema', 'panorama']) {
        assert.equal(CAMERA_PRESETS[name].smoothness, 'balanced', name);
    }
});

test('randonnée serre le chemin en relief naturel, grands voyages cadre large et très doux', () => {
    const rando = CAMERA_PRESETS.randonnee;
    assert.ok(rando.zoom > CAMERA_SETTING_DEFAULTS.zoom, 'caméra plus proche que le défaut');
    assert.equal(rando.exaggeration, 1.0, 'relief naturel');
    assert.equal(rando.hillshade, true, 'relief lisible à basse hauteur');
    assert.equal(rando.smoothness, 'reactive', 'sentiers en lacets suivis de près');

    const voyage = CAMERA_PRESETS.voyage;
    assert.ok(voyage.zoom < CAMERA_SETTING_DEFAULTS.zoom, 'cadrage plus large que le défaut');
    assert.equal(voyage.orientation, 'follow', 'la carte tourne encore, mais moins');
    assert.equal(voyage.smoothness, 'gentle', 'transitions adaptées aux longues distances');
});

test('les préréglages embarquent une ambiance cohérente', () => {
    for (const name of CAMERA_PRESET_ORDER) {
        const preset = CAMERA_PRESETS[name];
        for (const key of ['terrain', 'hillshade', 'sky', 'lighting']) {
            assert.equal(typeof preset[key], 'boolean', `${name}.${key}`);
        }
        assert.ok(preset.exaggeration >= 0.5 && preset.exaggeration <= 3, `${name} exagération`);
    }
});

test('les tolérances suivent les pas des curseurs', () => {
    // Flottants lus du curseur de zoom (pas de 0,1) : pas toujours exacts.
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.balade, zoom: 16.2 + 1e-9 }), 'balade');
    // Un cran entier du curseur d'inclinaison, en revanche, écarte du préréglage.
    assert.equal(cameraPresetOf({ ...CAMERA_PRESETS.balade, pitch: 56 }), null);
});

test('les clés absentes prennent les replis de la lecture, chaînes comprises', () => {
    assert.deepEqual(cameraSettingValues({}), CAMERA_SETTING_DEFAULTS);
    assert.deepEqual(cameraSettingValues({ pitch: '55', zoom: '16.2' }),
        { ...CAMERA_SETTING_DEFAULTS, pitch: 55, zoom: 16.2 });
    // Zoom 0 ou inclinaison 0 ne sont pas remplacés par le repli : ce sont
    // des réglages légitimes.
    assert.equal(cameraSettingValues({ pitch: 0 }).pitch, 0);
    assert.equal(cameraPresetOf({ pitch: '62', zoom: '15.5', auto_zoom: true, orientation: 'follow' }), 'cinema');
});

test('les valeurs des préréglages restent dans la plage des contrôles', () => {
    for (const name of CAMERA_PRESET_ORDER) {
        const preset = CAMERA_PRESETS[name];
        assert.ok(preset.pitch >= 0 && preset.pitch <= 80, `${name} inclinaison`);
        assert.ok(preset.zoom >= 12 && preset.zoom <= 18, `${name} zoom`);
        assert.ok(['follow', 'north'].includes(preset.orientation), `${name} orientation`);
    }
});
