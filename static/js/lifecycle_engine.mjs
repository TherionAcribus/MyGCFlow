// Moteur « cycle de vie » des pages Évolution et Mes poses.
//
// Sur ces pages, toutes les caches de la sélection sont ajoutées une fois à la
// couche de points ; le shader décide jour après jour de leur visibilité
// (placedDay / archivedDay contre la variable evoDay). mapgl.js pilote
// l'animation, les deux pipelines d'enregistrement et la carte au repos ; les
// données, la chronologie et l'horloge vivent dans le module de la page
// (evolution_data.js, poses_data.js), qui s'enregistre ici.
//
// Module feuille : aucune dépendance, pour être évalué avant ses importeurs
// (cf. AGENTS.md, ordre d'évaluation des modules).
//
// Interface d'un moteur :
//   id                         'evolution' | 'poses'
//   counterKeys                balises numériques animées de la ligne d'infos
//                              (la première alimente aussi #spanNbCaches)
//   infosTags                  toutes les balises du modèle ({date}, {total}…)
//   hasData()                  une chronologie à jouer existe
//   infosTemplate()            modèle courant de la ligne d'infos
//   begin(start, end, at, { stagger })
//                              début d'animation ; renvoie les valeurs des
//                              compteurs la veille du début ({ tag: n })
//   step(dates, at)            jours affichés -> { placed, archived,
//                              flashes?, values } (null si rien)
//                              flashes : [{ feature, options }] déjà résolus
//                              (moteurs à flashs par événement) ; absent, mapgl
//                              joue le flash d'apparition sur `placed` et le
//                              flash de disparition sur `archived`
//   frameVars(now, msPerDay)   variables de style evo* de l'image
//   end()                      fin d'animation (changements différés)
//   restState()                { day, date, values } à la date de fin
//   refreshRest()              la date de fin a changé (onglet Animation)
//   applySelection()           un filtre a changé
//   statsIndex()               vue de la chronologie pour Stats / barre
//   milestones(axisStart, span) repères par cache de la barre de chronologie
//                              → [{ offset, kind, code, value }] (optionnel ;
//                              Mes poses : première trouvaille, paliers ronds)
//   maxEventsInWindow(days)    pic d'événements, estimation de charge
//   renderPopup(feature, el)   popup d'un point
//   styleChanged()             la couche de points vient d'être recréée par
//                              un changement de style (optionnel ; Mes poses :
//                              attributs des effets de points)
//   infosValues(now)           valeurs texte de la ligne d'infos, qui priment
//                              sur les compteurs et la date du moteur
//                              (optionnel ; Parcours : date réelle, heure, km)
//   frameActive(now)           vrai tant que le moteur dessine entre deux jours
//                              (optionnel ; Parcours : tête et trait continus)
//   timelineBar                crochet de la barre de chronologie (optionnel ;
//                              Parcours : quanta sur des dates fictives) —
//                              { rangeEditable, wheelStep, revision(),
//                              series(axisStart, span), ticks(axisStart, span)
//                              → { bands, lines, labels }, marks(axisStart,
//                              span), edgeText / positionText / tipLines
//                              (axisStart, offset), dayOffset(start, offset,
//                              direction) } ; voir timeline_bar.js
//   titleText()                titre de la carte et de la vidéo imposé par la
//                              page, à la place de celui du thème (optionnel ;
//                              null : titre du thème ; Parcours : son nom)
//   timingUnits()              textes qui remplacent « n jours · n jours/s »
//                              en tête de la synthèse du minutage (optionnel ;
//                              Parcours : étapes et journées, ses « jours »
//                              moteur étant des quanta de 100 ms)
//   camera(leadMs, msPerDay)   pose la vue avant chaque rendu, après frameVars
//                              ; leadMs = une image en capture image par image
//                              (optionnel ; Parcours : caméra qui suit la tête)
//   playbackRate(ms)           vitesse de l'aperçu à cette image (0..1,
//                              optionnel ; jamais appelé en enregistrement ;
//                              Parcours en vue 3D : ralentit tant que la
//                              carte a des zones vides)
//   beforePlay()               promesse attendue avant de lancer un aperçu
//                              (optionnel ; Parcours en vue 3D : préparation
//                              de la carte). Résolue à false : annulée en
//                              cours de route, ne pas lancer (la vue 3D
//                              fermée pendant la préparation)
//   captureReady(ratio)        promesse attendue avant de composer chaque
//                              image d'une capture image par image (optionnel ;
//                              Parcours en vue 3D : carte 3D au repos, à la
//                              densité de la capture)
//   forcesImageCapture()       vrai : l'export passe en image par image même
//                              si la capture rapide est choisie (optionnel ;
//                              Parcours en vue 3D)
//   attributionText()          attribution peinte dans la vidéo à la place de
//                              celle du fond OpenLayers (optionnel ; Parcours
//                              en vue 3D : fonds et relief de la carte 3D)
//   namesPreview(features, round) étiquettes d'aperçu des pseudos des
//                              visiteurs (optionnel ; Mes poses) ; step() peut
//                              aussi renvoyer `names` (poses_names_model.mjs)

let current = null;

export function registerLifecycleEngine(engine) {
    current = engine || null;
}

export function lifecycleEngine() {
    return current;
}

// Vue 3D de la page principale (globe3d.js), qui n'a pas de moteur : elle
// fournit les seuls crochets liés à la carte affichée — beforePlay, playbackRate,
// captureReady, forcesImageCapture, attributionText.
let mapView = null;

export function registerMapView(view) {
    mapView = view || null;
}

// Crochets de la carte affichée, quelle que soit la page.
export function mapHooks() {
    return current || mapView;
}
