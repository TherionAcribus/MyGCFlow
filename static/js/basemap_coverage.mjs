// Couverture géographique d'un fond de carte limité à un territoire : les
// couches IGN (Plan IGN, estompage, courbes de niveau) ne couvrent que la
// France, outre-mer compris. Hors de ce territoire, le service renvoie des
// tuiles blanches (petits zooms) ou des 404 : l'app ne les propose donc que
// quand TOUS les points affichés sont couverts (docs/fonds-de-carte.md).
//
// Module pur (aucun DOM, aucun OpenLayers) : testé sous Node par
// tests/js/basemap_coverage.test.mjs. La couverture est construite à partir
// d'un GeoJSON en lon/lat — pour la France, les régions de
// static/geo/regions/FR.json (contours IGN simplifiés, DROM compris), plus
// Saint-Martin, Saint-Barthélemy et Saint-Pierre-et-Miquelon, que l'IGN
// couvre aussi (pays à part dans static/geo/countries.json).
//
// Règle d'un point (isCovered) :
// - dans un contour couvert, ou à moins de COVERAGE_TOLERANCE_KM d'un contour
//   (côtes et frontières simplifiées) ;
// - sinon à moins de COVERAGE_SEA_KM, à condition de n'être dans AUCUN autre
//   pays (`others`) : les îlots effacés par la simplification (Ouessant à
//   23 km du contour, Sein, Porquerolles, la Désirade…) restent couverts, Jersey
//   ou Genève non — hors de France, le Plan IGN est quasi vide.

// Tolérance autour des contours : les tracés sont simplifiés (3 décimales,
// généralisation mapshaper), un point sur la côte ou sur un îlot peut tomber
// juste à l'extérieur. 3 km la couvrent sans ouvrir les pays voisins (les
// tuiles IGN débordent d'ailleurs un peu des frontières).
export const COVERAGE_TOLERANCE_KM = 3;
export const COVERAGE_SEA_KM = 30;

const KM_PER_DEG_LAT = 110.574;
const KM_PER_DEG_LON_EQUATOR = 111.32;

function ringBBox(ring, box) {
    for (const point of ring) {
        const lon = point[0];
        const lat = point[1];
        if (lon < box[0]) box[0] = lon;
        if (lat < box[1]) box[1] = lat;
        if (lon > box[2]) box[2] = lon;
        if (lat > box[3]) box[3] = lat;
    }
}

function collectPolygons(geometry, out) {
    if (!geometry || typeof geometry !== 'object') return;
    const { type, coordinates } = geometry;
    if (type === 'Polygon' && Array.isArray(coordinates)) {
        out.push(coordinates);
    } else if (type === 'MultiPolygon' && Array.isArray(coordinates)) {
        for (const polygon of coordinates) if (Array.isArray(polygon)) out.push(polygon);
    } else if (type === 'GeometryCollection' && Array.isArray(geometry.geometries)) {
        for (const child of geometry.geometries) collectPolygons(child, out);
    }
}

// Construit la couverture depuis un GeoJSON (FeatureCollection, Feature ou
// géométrie). Chaque polygone garde son emprise, pour écarter d'un coup les
// points qui en sont loin. Retourne null sans aucun polygone exploitable.
export function buildCoverage(geojson) {
    const polygons = [];
    if (geojson?.type === 'FeatureCollection' && Array.isArray(geojson.features)) {
        for (const feature of geojson.features) collectPolygons(feature?.geometry, polygons);
    } else if (geojson?.type === 'Feature') {
        collectPolygons(geojson.geometry, polygons);
    } else {
        collectPolygons(geojson, polygons);
    }
    const parts = [];
    for (const rings of polygons) {
        const clean = rings.filter((ring) => Array.isArray(ring) && ring.length >= 4);
        if (clean.length === 0) continue;
        const bbox = [Infinity, Infinity, -Infinity, -Infinity];
        ringBBox(clean[0], bbox);
        parts.push({ bbox, rings: clean });
    }
    return parts.length > 0 ? { parts } : null;
}

function inBBox(box, lon, lat, marginLon = 0, marginLat = 0) {
    return lon >= box[0] - marginLon && lon <= box[2] + marginLon
        && lat >= box[1] - marginLat && lat <= box[3] + marginLat;
}

// Pair-impair sur tous les anneaux d'un polygone : un trou (anneau intérieur)
// ressort donc bien comme « dehors ».
function inPolygon(rings, lon, lat) {
    let inside = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const xi = ring[i][0], yi = ring[i][1];
            const xj = ring[j][0], yj = ring[j][1];
            if ((yi > lat) !== (yj > lat)
                && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
                inside = !inside;
            }
        }
    }
    return inside;
}

export function pointInCoverage(coverage, lon, lat) {
    if (!coverage) return false;
    for (const part of coverage.parts) {
        if (inBBox(part.bbox, lon, lat) && inPolygon(part.rings, lon, lat)) return true;
    }
    return false;
}

// Distance (km) d'un point au contour le plus proche, en projection locale
// équirectangulaire — largement assez précise à quelques kilomètres. Seuls les
// polygones dont l'emprise élargie de `maxKm` contient le point sont mesurés ;
// Infinity si aucun n'est à portée.
export function distanceToCoverageKm(coverage, lon, lat, maxKm = COVERAGE_TOLERANCE_KM) {
    if (!coverage) return Infinity;
    const kx = KM_PER_DEG_LON_EQUATOR * Math.cos((lat * Math.PI) / 180);
    const ky = KM_PER_DEG_LAT;
    const marginLon = kx > 0 ? maxKm / kx : 180;
    const marginLat = maxKm / ky;
    let best = Infinity;
    for (const part of coverage.parts) {
        if (!inBBox(part.bbox, lon, lat, marginLon, marginLat)) continue;
        for (const ring of part.rings) {
            for (let i = 1; i < ring.length; i++) {
                const ax = (ring[i - 1][0] - lon) * kx;
                const ay = (ring[i - 1][1] - lat) * ky;
                const bx = (ring[i][0] - lon) * kx;
                const by = (ring[i][1] - lat) * ky;
                const dx = bx - ax;
                const dy = by - ay;
                const len2 = dx * dx + dy * dy;
                const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
                const px = ax + t * dx;
                const py = ay + t * dy;
                const d = Math.hypot(px, py);
                if (d < best) best = d;
            }
        }
    }
    return best;
}

// `others` : couverture des AUTRES pays (buildCoverage), sans laquelle la
// bande de mer n'est pas accordée — un point qui y tombe compte alors comme
// dehors, et l'appelant peut charger les pays voisins pour trancher.
export function isCovered(coverage, lon, lat, {
    toleranceKm = COVERAGE_TOLERANCE_KM,
    seaKm = COVERAGE_SEA_KM,
    others = null,
} = {}) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return true;
    if (pointInCoverage(coverage, lon, lat)) return true;
    const reach = others ? Math.max(toleranceKm, seaKm) : toleranceKm;
    if (!(reach > 0)) return false;
    const d = distanceToCoverageKm(coverage, lon, lat, reach);
    if (d <= toleranceKm) return true;
    return Boolean(others) && d <= seaKm && !pointInCoverage(others, lon, lat);
}

// Verdict sur un ensemble de points [lon, lat] : `covered` vrai quand tous le
// sont (vrai aussi pour un ensemble vide : rien ne s'affichera hors du
// territoire). `outside` compte les points hors couverture. Les caches
// proches se ressemblent : le résultat est mémorisé par case d'environ 50 m
// (`memo`, Map optionnelle, à ne partager qu'entre appels aux mêmes
// couverture et options). Options : celles d'isCovered.
export function coverageVerdict(coverage, lonLats, { memo = null, ...options } = {}) {
    let total = 0;
    let outside = 0;
    if (!coverage) return { covered: false, total, outside };
    const cache = memo instanceof Map ? memo : new Map();
    for (const point of lonLats || []) {
        const lon = Number(point?.[0]);
        const lat = Number(point?.[1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        total += 1;
        const key = `${Math.round(lon * 2000)},${Math.round(lat * 2000)}`;
        let ok = cache.get(key);
        if (ok === undefined) {
            ok = isCovered(coverage, lon, lat, options);
            cache.set(key, ok);
        }
        if (!ok) outside += 1;
    }
    return { covered: outside === 0, total, outside };
}

// Territoires couverts par l'IGN mais rangés comme pays à part dans
// static/geo/countries.json (collectivités d'outre-mer).
export const IGN_EXTRA_TERRITORIES = Object.freeze(['MF', 'BL', 'PM']);

// Couverture IGN à partir des régions de la France (FR.json) et, quand ils
// sont chargés, des pays du monde (countries.json) : ceux-ci ajoutent les
// collectivités ci-dessus et donnent `others`, les autres pays, qui ouvrent la
// bande de mer d'isCovered. Retourne { coverage, others } (others null sans
// countries).
export function ignCoverageFrom(regionsFR, countries = null) {
    const countryFeatures = Array.isArray(countries?.features) ? countries.features : [];
    const idOf = (feature) => feature?.properties?.id;
    const extra = countryFeatures.filter((f) => IGN_EXTRA_TERRITORIES.includes(idOf(f)));
    const coverage = buildCoverage({
        type: 'FeatureCollection',
        features: [...(Array.isArray(regionsFR?.features) ? regionsFR.features : []), ...extra],
    });
    const others = countries
        ? buildCoverage({
            type: 'FeatureCollection',
            features: countryFeatures.filter((f) => idOf(f) !== 'FR' && !IGN_EXTRA_TERRITORIES.includes(idOf(f))),
        })
        : null;
    return { coverage, others };
}
