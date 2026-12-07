// Panneau « Traces GPS » de la page Parcours (lot 5) : liste des traces
// importées, réglage du décalage UTC, envoi et suppression. L'état du
// parcours ouvert (entrées, reconstruction, fuseau) arrive par `getState()`
// — le module reste sans import de parcours_data.js ; les opérations qui
// touchent le parcours entier (envoi mutualisé, rechargement, verrou) sont
// injectées en dépendances.
import { showConfirmation, showToast, t } from './notifications.js';
import { formatUtcOffset, offsetSourceLabel, trackRange } from './parcours_labels.mjs';
import { parcoursStops } from './parcours_model.mjs';
import { isDerivedStop } from './parcours_reconstruct.mjs';
import { OFFSET_COMPUTER, OFFSET_MANUAL, trackDiagnosis } from './parcours_tracks.mjs';
import { moveNearestHandle, trackTimeSpan } from './parcours_track_trim.mjs';

const el = (id) => document.getElementById(id);

// Décalages proposés pour l'heure locale des traces : de −12 h à +14 h, au
// quart d'heure (fuseaux à 30 et 45 minutes compris).
const UTC_OFFSET_CHOICES = Array.from({ length: (26 * 60) / 15 + 1 }, (_, i) => -12 * 60 + i * 15);

// « Fuseau de cet ordinateur » : suspect quand le parcours se passe loin du
// centre habituel des trouvailles — l'ordinateur peut avoir gardé le fuseau
// de la maison. Longitude : ≈ un fuseau par 10° d'écart.
const UTC_SUSPECT_LON_DEG = 10;

// deps : { getState, button, fetchJson, adjustmentsLocked, runUpload,
//          reloadAdjustments, receiveAdjustments, setTrackTrim }
// getState() → { inputs, ordered, utcOffset, homeCenter, trackMatches,
//                plannedLegs, selectedId }
export function createTracksPanel(deps) {
    const s = () => deps.getState() || {};

    // Éditeur de coupe (« Raccourcir ») : une trace à la fois, intervalle en
    // secondes UTC. Reste ouvert après une coupe (plusieurs coupes de
    // suite), l'intervalle repris sur toute la trace relue.
    let trimEdit = null;          // { trackId, start, end, reset }

    function computerOffsetSuspect() {
        const { inputs, ordered, utcOffset, homeCenter } = s();
        if (utcOffset?.source !== OFFSET_COMPUTER || !(inputs?.tracks || []).length) return false;
        if (!homeCenter || !ordered) return false;
        return parcoursStops(ordered).some((stop) => {
            const d = Math.abs(stop.lon - homeCenter.lon);
            return Math.min(d, 360 - d) > UTC_SUSPECT_LON_DEG;
        });
    }

    function render() {
        const { inputs, ordered, utcOffset, trackMatches } = s();
        const card = el('parcoursTracksCard');
        if (!card) return;
        card.hidden = !inputs;
        if (!inputs) return;
        renderPlanned();
        const tracks = inputs.tracks || [];
        const planned = inputs.planned || [];
        const count = tracks.length === 1 ? t('1 trace') : t('${n} traces', { n: tracks.length });
        const matched = trackMatches.size === 1
            ? t('1 étape calée sur une trace')
            : t('${n} étapes calées sur une trace', { n: trackMatches.size });
        const plannedCount = planned.length === 1 ? t('1 tracé prévu') : t('${n} tracés prévus', { n: planned.length });
        const parts = [];
        if (tracks.length) parts.push(`${count}, ${matched}`);
        if (planned.length) parts.push(plannedCount);
        const summaryText = parts.length ? parts.join(' · ') : t('Aucune trace pour ce parcours.');
        const summary = el('parcoursTrackSummary');
        if (summary) summary.textContent = summaryText;
        // Résumé lisible section repliée (en-tête de la section).
        const hint = el('parcoursTracksHint');
        if (hint) hint.textContent = summaryText;
        const offset = el('parcoursUtcOffset');
        if (offset) {
            if (!offset.options.length) {
                const auto = document.createElement('option');
                auto.value = '';
                offset.append(auto);
                for (const minutes of UTC_OFFSET_CHOICES) {
                    const opt = document.createElement('option');
                    opt.value = String(minutes);
                    opt.textContent = formatUtcOffset(minutes);
                    offset.append(opt);
                }
            }
            const manual = inputs.parcours?.utc_offset_minutes;
            offset.options[0].textContent = Number.isFinite(manual)
                ? t('Automatique')
                : t('Automatique : ${offset} (${source})', { offset: formatUtcOffset(utcOffset.minutes), source: offsetSourceLabel(utcOffset.source) });
            offset.value = Number.isFinite(manual) ? String(manual) : '';
        }
        const warn = el('parcoursUtcOffsetWarn');
        if (warn) {
            warn.hidden = !computerOffsetSuspect();
            const warnText = el('parcoursUtcOffsetWarnText');
            if (!warn.hidden && warnText) {
                warnText.textContent = t('Heures des traces calées sur le fuseau de cet ordinateur (${offset}) — vérifiez-le pour un parcours loin de chez vous.', { offset: formatUtcOffset(utcOffset.minutes) });
            }
        }
        const list = el('parcoursTracks');
        if (list) {
            // « 0 étape calée » n'est un problème que s'il y a des étapes à
            // caler : les bases ne sont jamais rattachées, elles ne comptent pas.
            const hasStops = parcoursStops(ordered).some(
                (stop) => !isDerivedStop(stop) && Number.isFinite(stop.lon) && Number.isFinite(stop.lat));
            list.replaceChildren(...tracks.map((track) => {
                const item = document.createElement('div');
                item.className = 'd-flex align-items-center gap-2 py-1 parcours-track';
                item.dataset.trackId = String(track.id);
                const text = document.createElement('div');
                text.className = 'flex-grow-1 min-w-0';
                const name = document.createElement('div');
                name.className = 'text-truncate';
                name.textContent = track.name || t('Trace');
                const detail = document.createElement('div');
                detail.className = 'small text-muted';
                const matched = [...trackMatches.values()].filter((m) => m.trackId === track.id).length;
                detail.textContent = [
                    trackRange(track, utcOffset.minutes),
                    t('${n} points', { n: track.pointCount }),
                    matched === 1 ? t('1 étape calée') : t('${n} étapes calées', { n: matched }),
                ].filter(Boolean).join(' · ');
                text.append(name, detail);
                const diagnosis = trackDiagnosis(track, {
                    matchedCount: matched,
                    dateStart: inputs.parcours?.date_start,
                    dateEnd: inputs.parcours?.date_end,
                    offsetMin: utcOffset.minutes,
                    hasStops,
                });
                if (diagnosis) {
                    // Diagnostic approximatif, jamais une accusation : la plage
                    // locale de la trace est lisible juste au-dessus, et une
                    // trace peut légitimement passer loin de toute cache.
                    const warning = document.createElement('div');
                    warning.className = 'small text-warning parcours-track-warning';
                    const icon = document.createElement('i');
                    icon.className = 'ti ti-alert-triangle me-1';
                    icon.setAttribute('aria-hidden', 'true');
                    const label = document.createElement('span');
                    label.textContent = diagnosis === 'outside-range'
                        ? t('Hors des dates du parcours')
                        : utcOffset.source === OFFSET_MANUAL
                            ? t('Ne passe à moins de 100 m d’aucune étape')
                            : t('Ne passe à moins de 100 m d’aucune étape — vérifiez l’heure locale des traces ci-dessous');
                    warning.append(icon, label);
                    text.append(warning);
                }
                if (track.trimmed) {
                    // Raccourcie : la trace complète reste gardée à côté.
                    const trimmed = document.createElement('div');
                    trimmed.className = 'small text-muted parcours-track-trimmed';
                    trimmed.textContent = t('Raccourcie — trace complète : ${range}', {
                        range: trackRange({ start: track.fullStart, end: track.fullEnd }, utcOffset.minutes),
                    });
                    text.append(trimmed);
                }
                const editing = trimEdit?.trackId === track.id;
                const actions = document.createElement('div');
                actions.className = 'd-flex align-items-center flex-shrink-0';
                const cut = deps.button(`btn btn-sm ${editing ? 'btn-primary' : 'btn-ghost-secondary'} parcours-track-trim-toggle`,
                    'ti-scissors', t('Raccourcir la trace'));
                cut.setAttribute('aria-expanded', String(editing));
                cut.disabled = deps.adjustmentsLocked();
                cut.addEventListener('click', () => toggleTrim(track));
                actions.append(cut);
                if (track.trimmed) {
                    const restore = deps.button('btn btn-sm btn-ghost-secondary parcours-track-restore', 'ti-arrow-back-up',
                        t('Rétablir la trace complète'));
                    restore.disabled = deps.adjustmentsLocked();
                    restore.addEventListener('click', () => confirmRestoreTrack(track));
                    actions.append(restore);
                }
                const remove = deps.button('btn btn-sm btn-ghost-danger parcours-track-delete', 'ti-trash', t('Supprimer la trace'));
                remove.addEventListener('click', () => confirmDeleteTrack(track));
                actions.append(remove);
                item.append(text, actions);
                return editing ? [item, trimEditor(track)] : [item];
            }).flat());
        }
        syncTrim();
    }

    // --- Raccourcir une trace ---------------------------------------------------
    //
    // Curseurs « Début » et « Fin » sur la durée de la trace (heure locale du
    // parcours, à la seconde) ; la partie choisie est peinte sur le plan
    // (parcours_plan.mjs › setTrackTrim) et un clic sur la trace y place la
    // borne la plus proche dans le temps. « Garder cette partie » coupe le
    // début et la fin ; « Retirer cette partie » enlève un morceau (au
    // milieu : la trace est coupée en deux). La première coupe garde la
    // trace complète, que « Rétablir la trace complète » rend.
    function trackOf(id) {
        return (s().inputs?.tracks || []).find((track) => track.id === id) || null;
    }

    function toggleTrim(track) {
        if (trimEdit?.trackId === track.id) {
            trimEdit = null;
        } else {
            const span = trackTimeSpan(track.segments);
            trimEdit = span ? { trackId: track.id, start: span[0], end: span[1] } : null;
        }
        render();
    }

    // Éditeur fermé si sa trace a disparu ; intervalle borné à la trace
    // (relue après une coupe : de nouveau toute la trace).
    function syncTrim() {
        const track = trimEdit && trackOf(trimEdit.trackId);
        const span = track && trackTimeSpan(track.segments);
        if (trimEdit && (!span || !s().selectedId)) trimEdit = null;
        if (trimEdit) {
            if (trimEdit.reset) {
                trimEdit = { trackId: trimEdit.trackId, start: span[0], end: span[1] };
            } else {
                trimEdit.start = Math.min(Math.max(trimEdit.start, span[0]), span[1]);
                trimEdit.end = Math.min(Math.max(trimEdit.end, trimEdit.start), span[1]);
            }
        }
        deps.setTrackTrim?.(trimEdit ? { ...trimEdit, onPick: pickTrimTime } : null);
    }

    function clockText(seconds, span) {
        const offset = s().utcOffset?.minutes || 0;
        const d = new Date((Math.round(seconds) + offset * 60) * 1000);
        const pad = (n) => String(n).padStart(2, '0');
        const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
        // Trace sur plusieurs jours : la date devant l'heure.
        const first = new Date((span[0] + offset * 60) * 1000);
        const last = new Date((span[1] + offset * 60) * 1000);
        if (first.getUTCDate() === last.getUTCDate() && first.getUTCMonth() === last.getUTCMonth()) return time;
        return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${time}`;
    }

    function durationText(seconds) {
        const minutes = Math.round(seconds / 60);
        if (minutes < 1) return t('${n} s', { n: Math.round(seconds) });
        if (minutes < 60) return t('${n} min', { n: minutes });
        return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
    }

    function trimEditor(track) {
        const span = trackTimeSpan(track.segments);
        const box = document.createElement('div');
        box.className = 'parcours-track-trim';
        box.dataset.trackId = String(track.id);
        const help = document.createElement('div');
        help.className = 'small text-muted';
        help.textContent = t('Choisissez une partie de la trace avec les curseurs, ou cliquez sur la trace dans la carte pour y placer la borne la plus proche.');
        box.append(help);
        const slider = (cls, label) => {
            const row = document.createElement('label');
            row.className = 'd-block small mt-1';
            const head = document.createElement('div');
            head.className = 'd-flex justify-content-between';
            const name = document.createElement('span');
            name.textContent = label;
            const value = document.createElement('span');
            value.className = `fw-medium ${cls}-time`;
            head.append(name, value);
            const input = document.createElement('input');
            input.type = 'range';
            input.className = `form-range ${cls}`;
            input.min = String(span[0]);
            input.max = String(span[1]);
            input.step = '1';
            row.append(head, input);
            box.append(row);
            return { input, value };
        };
        const start = slider('parcours-trim-start', t('Début'));
        const end = slider('parcours-trim-end', t('Fin'));
        const summary = document.createElement('div');
        summary.className = 'small mt-1 parcours-trim-summary';
        box.append(summary);
        const buttons = document.createElement('div');
        buttons.className = 'd-flex flex-wrap gap-2 mt-2';
        const keep = deps.button('btn btn-sm btn-primary parcours-trim-keep', 'ti-scissors',
            t('Ne garder que la partie choisie (couper le début et la fin)'), { text: t('Garder cette partie') });
        const drop = deps.button('btn btn-sm btn-outline-danger parcours-trim-remove', 'ti-eraser',
            t('Retirer la partie choisie (au milieu : la trace est coupée en deux)'), { text: t('Retirer cette partie') });
        const close = deps.button('btn btn-sm btn-link parcours-trim-close', 'ti-x', t('Fermer'), { text: t('Fermer') });
        buttons.append(keep, drop, close);
        box.append(buttons);

        // Mise à jour sur place (pas de render : le curseur garderait mal le
        // pointeur en plein glisser).
        const sync = () => {
            start.input.value = String(trimEdit.start);
            end.input.value = String(trimEdit.end);
            start.value.textContent = clockText(trimEdit.start, span);
            end.value.textContent = clockText(trimEdit.end, span);
            const whole = trimEdit.start <= span[0] && trimEdit.end >= span[1];
            summary.textContent = whole
                ? t('Toute la trace est choisie.')
                : t('Partie choisie : ${duration}', { duration: durationText(trimEdit.end - trimEdit.start) });
            const locked = deps.adjustmentsLocked();
            keep.disabled = locked || whole || trimEdit.end <= trimEdit.start;
            drop.disabled = locked || whole || trimEdit.end <= trimEdit.start;
        };
        box.syncTrim = sync;
        start.input.addEventListener('input', () => {
            trimEdit.start = Math.min(Number(start.input.value), trimEdit.end);
            sync();
            syncTrim();
        });
        end.input.addEventListener('input', () => {
            trimEdit.end = Math.max(Number(end.input.value), trimEdit.start);
            sync();
            syncTrim();
        });
        keep.addEventListener('click', () => cutTrack(track, 'keep'));
        drop.addEventListener('click', () => cutTrack(track, 'remove'));
        close.addEventListener('click', () => {
            trimEdit = null;
            render();
        });
        sync();
        return box;
    }

    // Clic sur la trace dans la carte : la borne la plus proche dans le temps.
    function pickTrimTime(seconds) {
        if (!trimEdit) return;
        Object.assign(trimEdit, moveNearestHandle(trimEdit, seconds));
        const box = el('parcoursTracks')?.querySelector(`.parcours-track-trim[data-track-id="${trimEdit.trackId}"]`);
        box?.syncTrim?.();
        syncTrim();
    }

    async function cutTrack(track, mode) {
        const { selectedId } = s();
        if (!selectedId || deps.adjustmentsLocked() || trimEdit?.trackId !== track.id) return;
        const pid = selectedId;
        try {
            await deps.fetchJson(`/api/parcours/${pid}/tracks/${track.id}/cut`, {
                method: 'POST',
                body: JSON.stringify({ start: trimEdit.start, end: trimEdit.end, mode }),
            });
            // Coupes suivantes : la sélection repart de toute la trace relue.
            if (trimEdit?.trackId === track.id) trimEdit.reset = true;
            await deps.reloadAdjustments(pid, { tracks: true });
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    function confirmRestoreTrack(track) {
        const { selectedId } = s();
        if (!selectedId || deps.adjustmentsLocked()) return;
        const name = track.name || t('Trace');
        showConfirmation(
            t('Rétablir la trace « ${name} » telle qu’importée ? Toutes ses coupes seront annulées.', { name }),
            t('Rétablir la trace complète'),
            () => restoreTrack(track.id),
            null,
            { confirmText: t('Rétablir') },
        );
    }

    async function restoreTrack(id) {
        const { selectedId } = s();
        if (!selectedId || deps.adjustmentsLocked()) return;
        const pid = selectedId;
        try {
            await deps.fetchJson(`/api/parcours/${pid}/tracks/${id}/restore`, { method: 'POST' });
            if (trimEdit?.trackId === id) trimEdit.reset = true;
            await deps.reloadAdjustments(pid, { tracks: true });
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    // Tracés prévus : nom, longueur, dénivelé, trajets qui le suivent
    // (détachés exclus), suppression.
    function renderPlanned() {
        const { inputs, plannedLegs } = s();
        const list = el('parcoursPlannedList');
        if (!list) return;
        const legs = [...(plannedLegs?.values() || [])];
        list.replaceChildren(...(inputs?.planned || []).map((route) => {
            const item = document.createElement('div');
            item.className = 'd-flex align-items-center gap-2 py-1 parcours-planned';
            item.dataset.plannedId = String(route.id);
            const icon = document.createElement('i');
            icon.className = 'ti ti-route text-muted';
            icon.setAttribute('aria-hidden', 'true');
            const text = document.createElement('div');
            text.className = 'flex-grow-1 min-w-0';
            const name = document.createElement('div');
            name.className = 'text-truncate';
            name.textContent = route.name || t('Tracé prévu');
            const detail = document.createElement('div');
            detail.className = 'small text-muted';
            const following = legs.filter((leg) => leg.plannedId === route.id && !leg.detached).length;
            detail.textContent = [
                t('tracé prévu'),
                Number.isFinite(route.lengthM) ? t('${km} km', { km: (route.lengthM / 1000).toFixed(1) }) : '',
                Number.isFinite(route.ascentM) ? t('D+ ${m} m', { m: Math.round(route.ascentM) }) : '',
                following === 1 ? t('1 trajet le suit') : t('${n} trajets le suivent', { n: following }),
            ].filter(Boolean).join(' · ');
            text.append(name, detail);
            if (following === 0) {
                // Aucune étape à moins de 300 m : tracé d'une autre sortie,
                // ou étapes ailleurs.
                const warning = document.createElement('div');
                warning.className = 'small text-warning parcours-planned-warning';
                warning.textContent = t('Ne passe près d’aucune paire d’étapes consécutives (300 m)');
                text.append(warning);
            }
            const remove = deps.button('btn btn-sm btn-ghost-danger parcours-planned-delete', 'ti-trash',
                t('Supprimer le tracé prévu'));
            remove.addEventListener('click', () => confirmDeletePlanned(route, following));
            item.append(icon, text, remove);
            return item;
        }));
    }

    // Suppression d'un tracé prévu : confirmation — les trajets qui le
    // suivent repasseront à l'itinéraire calculé ou à la ligne droite, et
    // le fichier importé n'est pas récupérable sans l'original.
    function confirmDeletePlanned(route, following) {
        const { selectedId } = s();
        if (!selectedId || deps.adjustmentsLocked()) return;
        const name = route.name || t('Tracé prévu');
        let message;
        if (following === 1) {
            message = t('Supprimer le tracé prévu « ${name} » ? Le trajet qui le suit ne le suivra plus. Cette suppression est définitive.', { name });
        } else if (following > 1) {
            message = t('Supprimer le tracé prévu « ${name} » ? Les ${n} trajets qui le suivent ne le suivront plus. Cette suppression est définitive.', { name, n: following });
        } else {
            message = t('Supprimer le tracé prévu « ${name} » ? Cette suppression est définitive.', { name });
        }
        showConfirmation(
            message,
            t('Supprimer le tracé prévu'),
            () => deletePlanned(route.id),
            null,
            { danger: true, confirmText: t('Supprimer') },
        );
    }

    async function deletePlanned(id) {
        const { selectedId } = s();
        if (!selectedId || deps.adjustmentsLocked()) return;
        const pid = selectedId;
        try {
            await deps.fetchJson(`/api/parcours/${pid}/planned/${id}`, { method: 'DELETE' });
            await deps.reloadAdjustments(pid, { tracks: true });
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    async function upload(files) {
        const { selectedId } = s();
        if (!selectedId || deps.adjustmentsLocked() || files.length === 0) return;
        // Fichiers glissés n'importe où : la section repliée montre l'envoi.
        const card = el('parcoursTracksCard');
        if (card) card.open = true;
        // Même garde que les photos : la destination est le parcours ouvert
        // au début de l'envoi (partagée dans runUpload).
        await deps.runUpload('track', files);
    }

    // Suppression d'une trace : confirmation — la trace n'existe plus côté
    // serveur ensuite, irrécupérable sans le fichier d'origine.
    function confirmDeleteTrack(track) {
        const { selectedId } = s();
        if (!selectedId || deps.adjustmentsLocked()) return;
        const name = track.name || t('Trace');
        showConfirmation(
            t('Supprimer la trace « ${name} » ? Cette suppression est définitive.', { name }),
            t('Supprimer la trace'),
            () => deleteTrack(track.id),
            null,
            { danger: true, confirmText: t('Supprimer') },
        );
    }

    async function deleteTrack(id) {
        const { selectedId } = s();
        if (!selectedId || deps.adjustmentsLocked()) return;
        const pid = selectedId;
        try {
            await deps.fetchJson(`/api/parcours/${pid}/tracks/${id}`, { method: 'DELETE' });
            await deps.reloadAdjustments(pid, { tracks: true });
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    async function setUtcOffset(value) {
        const { selectedId, inputs } = s();
        if (!selectedId || deps.adjustmentsLocked()) return;
        const pid = selectedId;
        try {
            const body = await deps.fetchJson(`/api/parcours/${pid}`, {
                method: 'PATCH', body: JSON.stringify({ utc_offset_minutes: value }),
            });
            if (pid !== s().selectedId) return;
            inputs.parcours = body.parcours;
            deps.receiveAdjustments({}, pid);
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    function bind() {
        el('btnParcoursTracksStop')?.addEventListener('click', () => deps.cancelUploads('track'));
        const input = el('parcoursTrackInput');
        el('btnParcoursAddTracks')?.addEventListener('click', () => input?.click());
        input?.addEventListener('change', () => {
            const files = [...(input.files || [])];
            input.value = '';
            upload(files);
        });
        const offset = el('parcoursUtcOffset');
        offset?.addEventListener('change', () => setUtcOffset(offset.value === '' ? null : Number(offset.value)));
    }

    return {
        bind, render, upload, offsetSuspect: computerOffsetSuspect,
        // Relevé des tests : éditeur de coupe ouvert ({ trackId, start, end }) ou null.
        trimEdit: () => (trimEdit ? { trackId: trimEdit.trackId, start: trimEdit.start, end: trimEdit.end } : null),
    };
}
