// OpenLayers mis de côté pendant une vue 3D : la carte MapLibre est montée dans
// le même viewport, sous ses couches. Partagé par le survol d'un parcours
// (parcours_3d.js) et le globe de « Mes Géocaches » (globe3d.js).

// Masque les couches, sauf celles que `keeps(layer)` garde (elles portent ce qui
// reste dessiné par OpenLayers), et coupe les interactions ; renvoie la
// restitution. Une couche rallumée ou ajoutée pendant la vue 3D est remasquée,
// et sa visibilité voulue retenue pour la sortie.
export function setOlAside(olMap, keeps) {
    const saved = new Map();
    const keys = [];
    let applying = false;
    const setVisible = (layer, visible) => {
        applying = true;
        try { layer.setVisible(visible); } finally { applying = false; }
    };
    const hide = (layer) => {
        if (keeps(layer)) return;
        if (!saved.has(layer)) saved.set(layer, layer.getVisible());
        setVisible(layer, false);
        keys.push(layer.on('change:visible', () => {
            if (applying) return;
            saved.set(layer, layer.getVisible());
            if (layer.getVisible()) setVisible(layer, false);
        }));
    };
    olMap.getLayers().forEach(hide);
    keys.push(olMap.getLayers().on('add', (event) => hide(event.element)));
    const interactions = [];
    olMap.getInteractions().forEach((interaction) => {
        interactions.push([interaction, interaction.getActive()]);
        interaction.setActive(false);
    });
    olMap.getViewport().classList.add('is-survol3d');
    return () => {
        window.ol?.Observable?.unByKey(keys);
        saved.forEach((visible, layer) => setVisible(layer, visible));
        for (const [interaction, wasActive] of interactions) interaction.setActive(wasActive);
        olMap.getViewport().classList.remove('is-survol3d');
        olMap.render();
    };
}
