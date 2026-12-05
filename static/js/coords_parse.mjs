// Coordonnées saisies à la main → { lat, lon } (degrés décimaux), ou null.
//
// Formats acceptés (casse et espaces libres) :
// - décimal : « 48.85837, 2.29448 », « 48.85837 2.29448 », « 48,85837 2,29448 »
//   (virgule décimale à la française quand les deux nombres sont séparés par
//   une espace), « 48.85837; 2.29448 » ;
// - geocaching.com (degrés, minutes décimales) : « N 48° 51.502 E 002° 17.669 »,
//   « N48 51.502 W2 17.669 » ;
// - degrés, minutes, secondes : « N 48° 51' 30" E 2° 17' 40" ».
//
// Module pur (ni DOM ni OpenLayers) : testé sous Node
// (tests/js/coords_parse.test.mjs).

const HEMI_RE = /^([NS])\s*(.+?)\s*([EW])\s*(.+)$/;
const NUMBER = '[-+]?\\d+(?:[.,]\\d+)?';
const SPACE_PAIR_RE = new RegExp(`^(${NUMBER})\\s+(${NUMBER})$`);

// Une moitié « 48° 51.502 » (degrés [minutes [secondes]]) → degrés positifs
// ou signés, null si illisible.
function parsePart(text) {
    const cleaned = text
        .replace(/[°º]/g, ' ')
        .replace(/[′’']/g, ' ')
        .replace(/[″"]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((value) => value.replace(',', '.'));
    if (cleaned.length === 0 || cleaned.length > 3) return null;
    if (!cleaned.every((value) => /^[-+]?\d+(?:\.\d+)?$/.test(value))) return null;
    const [deg, min = 0, sec = 0] = cleaned.map(Number);
    if (cleaned.length > 1 && !Number.isInteger(deg)) return null;
    if (min < 0 || min >= 60 || sec < 0 || sec >= 60) return null;
    const sign = deg < 0 || Object.is(deg, -0) ? -1 : 1;
    return sign * (Math.abs(deg) + min / 60 + sec / 3600);
}

function valid(lat, lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { lat, lon };
}

export function parseLatLon(input) {
    if (typeof input !== 'string') return null;
    const text = input.trim().toUpperCase().replace(/\s+/g, ' ');
    if (!text) return null;
    const hemi = HEMI_RE.exec(text);
    if (hemi) {
        const lat = parsePart(hemi[2]);
        const lon = parsePart(hemi[4]);
        if (lat === null || lon === null || lat < 0 || lon < 0) return null;
        return valid(hemi[1] === 'S' ? -lat : lat, hemi[3] === 'W' ? -lon : lon);
    }
    const pair = SPACE_PAIR_RE.exec(text);
    if (pair) return valid(Number(pair[1].replace(',', '.')), Number(pair[2].replace(',', '.')));
    const parts = text.split(text.includes(';') ? ';' : ',').map((part) => part.trim());
    if (parts.length !== 2) return null;
    const lat = parsePart(parts[0]);
    const lon = parsePart(parts[1]);
    return lat === null || lon === null ? null : valid(lat, lon);
}

// Affichage du formulaire : décimal à 5 décimales (~1 m), relisible par
// parseLatLon.
export function formatLatLon({ lat, lon }) {
    return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}
