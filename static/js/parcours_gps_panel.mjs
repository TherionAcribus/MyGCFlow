// Panneau « GPS Garmin » de la page Parcours (gps_visits.py) : lit le
// journal des visites d'un GPS branché (`Garmin/geocache_visits.txt`) ou
// le fichier choisi à la main, puis rouvre le parcours — les heures du GPS
// calent les étapes (`gpsAnchors` de parcours_tracks.mjs) et les caches
// absentes du My Finds deviennent des étapes « lues sur le GPS ».
//
// Les visites sont gardées pour TOUS les parcours (table `gps_visit`) : le
// fichier est cumulatif, un parcours créé plus tard en profite même GPS
// vidé. L'état du parcours ouvert arrive par `getState()` ; le module reste
// sans import de parcours_data.js.
import { showConfirmation, showToast, t } from './notifications.js';
import { CONFIG } from './init.js';
import { FETCH_TIMEOUTS, fetchWithTimeout } from './fetch_with_timeout.mjs';
import { formatDay } from './parcours_labels.mjs';
import { parcoursStops } from './parcours_model.mjs';

const el = (id) => document.getElementById(id);
const SHORT = { day: 'numeric', month: 'short', year: 'numeric' };

// Bilan d'un import, pour le toast : « 12 visites lues, 3 nouvelles ».
export function gpsReportText(report) {
    if (!report) return '';
    const parts = [report.visits === 1 ? t('1 visite lue') : t('${n} visites lues', { n: report.visits })];
    if (report.added === 0) parts.push(t('aucune nouvelle'));
    else parts.push(report.added === 1 ? t('1 nouvelle') : t('${n} nouvelles', { n: report.added }));
    if (report.located > 0) {
        parts.push(report.located === 1
            ? t('1 cache située grâce aux fichiers du GPS')
            : t('${n} caches situées grâce aux fichiers du GPS', { n: report.located }));
    }
    return parts.join(', ');
}

// deps : { getState, fetchJson, reload }
// getState() → { inputs, ordered, gpsAnchors (Map), selectedId }
export function createGpsPanel(deps) {
    const s = () => deps.getState() || {};
    let busy = false;
    let lastStatus = '';

    function setStatus(text) {
        lastStatus = text || '';
        const status = el('parcoursGpsStatus');
        if (status) status.textContent = lastStatus;
    }

    function setBusy(value) {
        busy = value;
        for (const id of ['btnParcoursGpsRead', 'btnParcoursGpsFile', 'btnParcoursGpsClear']) {
            const button = el(id);
            if (button) button.disabled = value;
        }
        for (const button of el('parcoursGpsDevices')?.querySelectorAll('button') || []) button.disabled = value;
    }

    // Ce que le GPS apporte au parcours ouvert.
    function summaryText() {
        const { inputs, ordered, gpsAnchors } = s();
        const stored = inputs?.gpsVisits?.count || 0;
        if (!stored) return t('Aucune visite de GPS importée.');
        const stops = ordered ? parcoursStops(ordered) : [];
        const timed = gpsAnchors?.size || 0;
        const only = stops.filter((stop) => stop.gps).length;
        const parts = [];
        if (timed) parts.push(timed === 1 ? t('1 étape à l’heure du GPS') : t('${n} étapes à l’heure du GPS', { n: timed }));
        // Étapes que seul le GPS connaît (absentes du My Finds et des logs).
        if (only) {
            parts.push(only === 1
                ? t('1 lue sur le GPS seulement')
                : t('${n} lues sur le GPS seulement', { n: only }));
        }
        return parts.length ? parts.join(' · ') : t('Aucune visite du GPS aux dates de ce parcours.');
    }

    function render() {
        const { inputs } = s();
        const card = el('parcoursGpsCard');
        if (!card) return;
        card.hidden = !inputs;
        if (!inputs) return;
        const text = summaryText();
        const summary = el('parcoursGpsSummary');
        if (summary) summary.textContent = text;
        const hint = el('parcoursGpsHint');
        if (hint) hint.textContent = text;
        const visits = inputs.gpsVisits || { count: 0 };
        const stored = el('parcoursGpsStored');
        if (stored) {
            stored.textContent = visits.count > 0 && visits.first && visits.last
                ? t('${n} visites gardées, du ${first} au ${last}, pour tous les parcours', {
                    n: visits.count,
                    first: formatDay(visits.first.slice(0, 10), SHORT),
                    last: formatDay(visits.last.slice(0, 10), SHORT),
                })
                : '';
        }
        const clear = el('btnParcoursGpsClear');
        if (clear) clear.hidden = !(visits.count > 0);
        // Caches du GPS sans position : ni dans les fichiers du GPS, ni sur
        // une fiche lue — à compléter depuis geocaching.com.
        const unplaced = Array.isArray(inputs.gpsUnplaced) ? inputs.gpsUnplaced : [];
        const box = el('parcoursGpsUnplaced');
        if (box) {
            box.hidden = unplaced.length === 0;
            box.textContent = unplaced.length === 0 ? '' : t('Sans position, donc pas sur la carte : ${codes}. Chargez-les sur le GPS puis relisez-le, ou complétez le parcours depuis geocaching.com.', {
                codes: unplaced.map((item) => item.code).join(', '),
            });
        }
        setStatus(lastStatus);
    }

    async function afterImport(body) {
        const report = body?.report;
        setStatus('');
        showToast(gpsReportText(report), 'success', report?.device || t('GPS Garmin'));
        await deps.reload();
    }

    async function importDevice(deviceId) {
        if (busy) return;
        setBusy(true);
        setStatus(t('Lecture du GPS…'));
        try {
            const body = await deps.fetchJson('/api/parcours/gps/import', {
                method: 'POST',
                body: JSON.stringify({ device: deviceId }),
                timeoutMs: FETCH_TIMEOUTS.upload,
            });
            const devices = el('parcoursGpsDevices');
            if (devices) { devices.hidden = true; devices.replaceChildren(); }
            await afterImport(body);
        } catch (error) {
            setStatus('');
            showToast(error.message || t('Lecture du GPS impossible'), 'warning', t('GPS Garmin'));
        } finally {
            setBusy(false);
        }
    }

    // « Lire le GPS » : un seul GPS branché, il est lu tout de suite ;
    // plusieurs, on propose de choisir ; aucun, on explique.
    async function readDevice() {
        if (busy) return;
        setBusy(true);
        setStatus(t('Recherche du GPS…'));
        let devices = [];
        try {
            devices = (await deps.fetchJson('/api/parcours/gps')).devices || [];
        } catch (error) {
            setStatus('');
            setBusy(false);
            showToast(error.message || t('Recherche du GPS impossible'), 'warning', t('GPS Garmin'));
            return;
        }
        setBusy(false);
        const box = el('parcoursGpsDevices');
        if (devices.length === 0) {
            if (box) { box.hidden = true; box.replaceChildren(); }
            setStatus(t('Aucun GPS Garmin détecté. Branchez-le (il doit apparaître comme un lecteur), ou choisissez le fichier geocache_visits.txt de son dossier Garmin.'));
            return;
        }
        if (devices.length === 1) {
            await importDevice(devices[0].id);
            return;
        }
        setStatus(t('Plusieurs GPS branchés : lequel lire ?'));
        if (box) {
            box.replaceChildren(...devices.map((device) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-sm btn-outline-primary';
                button.dataset.gpsDevice = device.id;
                button.textContent = `${device.name} (${device.root})`;
                button.addEventListener('click', () => importDevice(device.id));
                return button;
            }));
            box.hidden = false;
        }
    }

    async function importFile(file) {
        if (!file || busy) return;
        setBusy(true);
        setStatus(t('Lecture du fichier…'));
        try {
            const form = new FormData();
            form.append('visits', file, file.name);
            const response = await fetchWithTimeout(`${CONFIG.BASE_URL}/api/parcours/gps/import`,
                { method: 'POST', body: form }, { timeoutMs: FETCH_TIMEOUTS.upload, t });
            const body = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(body.message || `HTTP ${response.status}`);
            await afterImport(body);
        } catch (error) {
            setStatus('');
            showToast(error.message || t('Fichier refusé'), 'warning', t('GPS Garmin'));
        } finally {
            setBusy(false);
        }
    }

    function clearVisits() {
        const count = s().inputs?.gpsVisits?.count || 0;
        showConfirmation(
            t('Oublier les ${n} visites lues sur le GPS ? Tous les parcours perdent leurs heures du GPS et les caches absentes du My Finds. Relire le GPS les remet.', { n: count }),
            t('Oublier les visites du GPS'),
            async () => {
                setBusy(true);
                try {
                    await deps.fetchJson('/api/parcours/gps/visits', { method: 'DELETE' });
                    await deps.reload();
                } catch (error) {
                    showToast(error.message || t('Impossible d’oublier les visites'), 'warning', t('GPS Garmin'));
                } finally {
                    setBusy(false);
                }
            },
            null,
            { confirmText: t('Oublier'), danger: true },
        );
    }

    function bind() {
        el('btnParcoursGpsRead')?.addEventListener('click', () => readDevice());
        const input = el('parcoursGpsInput');
        el('btnParcoursGpsFile')?.addEventListener('click', () => input?.click());
        input?.addEventListener('change', () => {
            const file = input.files?.[0] || null;
            input.value = '';
            importFile(file);
        });
        el('btnParcoursGpsClear')?.addEventListener('click', () => clearVisits());
    }

    return { bind, render, importFile };
}
