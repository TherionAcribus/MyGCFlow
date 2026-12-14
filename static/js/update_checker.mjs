// Vérification des mises à jour et rappel persistant de l'en-tête.
//
// Module autonome (pas d'import de index.js) : la page Statistiques l'utilise
// aussi, sans charger le graphe de la carte. Le serveur mémorise la dernière
// version plus récente vue ; une réponse « vérification reportée » peut donc
// encore porter `latest_version`, et le rappel survit au rechargement.

import { showSuccess, showError, showWarning, t } from './notifications.js';
import { saveSettingsPatch } from './settings_api.mjs';
import { getBsModal } from './ui_bootstrap.js';

const DEBUG_UPDATES = false;
const dbgUpdates = (...args) => { if (DEBUG_UPDATES) console.log(...args); };

let manualCheckPromise = null;

export function checkVersionInit(enabled) {
    // Les nouveautés de la version installée passent avant la recherche d'une
    // version suivante : les deux modales ne doivent pas se superposer. Elles
    // restent interrogées même quand la vérification automatique est coupée —
    // ce ne sont pas des données distantes, mais le contenu de la version
    // que l'utilisateur vient d'installer.
    const whatsNewDone = checkWhatsNew();
    if (enabled === true || enabled === 'true') {
        whatsNewDone.finally(() => checkVersion('init'));
    }
}

export function checkVersion(mode = 'manual') {
    if (mode !== 'init' && manualCheckPromise) return manualCheckPromise;

    const reminder = document.getElementById('appHeaderUpdate');
    if (mode !== 'init' && reminder) {
        reminder.disabled = true;
        reminder.setAttribute('aria-busy', 'true');
    }

    const request = fetch(`/check_version?mode=${encodeURIComponent(mode)}`)
        .then(response => {
            if (!response.ok) {
                throw new Error(`Erreur HTTP ${response.status}: ${response.statusText}`);
            }
            return response.json();
        })
        .then(data => {
            dbgUpdates('[checkVersion] mode:', mode, '| données API:', data);
            displayCheckVersion(data, mode);
        })
        .catch(error => {
            console.error('Erreur lors de la vérification de version:', error);
            if (mode !== 'init') {
                showError(
                    t('Impossible de vérifier les mises à jour. Vérifiez votre connexion.'),
                    t('Erreur de vérification')
                );
            }
        })
        .finally(() => {
            if (reminder) {
                reminder.disabled = false;
                reminder.removeAttribute('aria-busy');
            }
            if (mode !== 'init') manualCheckPromise = null;
        });

    if (mode !== 'init') manualCheckPromise = request;
    return request;
}

function updateReminder(data) {
    const button = document.getElementById('appHeaderUpdate');
    if (!button) return;

    const version = data?.latest_version?.version;
    if (!data?.update_available || data?.skipped || !version) {
        button.hidden = true;
        return;
    }

    const versionEl = document.getElementById('appHeaderUpdateVersion');
    if (versionEl) versionEl.textContent = version;
    const label = t('Nouvelle version ${version} trouvée', { version });
    button.title = label;
    button.setAttribute('aria-label', label);
    if (!button.dataset.bound) {
        button.dataset.bound = '1';
        button.addEventListener('click', () => checkVersion('manual'));
    }
    button.hidden = false;
}

function hideReminder() {
    const button = document.getElementById('appHeaderUpdate');
    if (button) button.hidden = true;
}

function displayCheckVersion(data, mode) {
    dbgUpdates('[displayCheckVersion] mode:', mode, '| data:', data);

    const manual = mode !== 'init';
    updateReminder(data);

    if (data.error === true) {
        // Erreur réseau ou serveur : visible seulement si l'utilisateur a demandé
        // la vérification. Au démarrage, elle reste dans les journaux serveur.
        if (manual) {
            showError(
                t('Impossible de vérifier les mises à jour. Vérifiez votre connexion.'),
                t('Erreur de vérification')
            );
        }
        return;
    }

    if (data.checked === false) {
        // Vérification reportée : le rappel persistant a été posé si une
        // version mémorisée était jointe, mais rien ne doit rouvrir la modale.
        dbgUpdates('[displayCheckVersion] vérification reportée');
        return;
    }

    if (!data.update_available) {
        if (manual) {
            showSuccess(t('Votre application est à jour'), t('Version actuelle'));
        }
        return;
    }

    if (data.skipped && !manual) {
        // L'utilisateur a demandé à ne plus être averti pour cette version-là.
        dbgUpdates('[displayCheckVersion] version ignorée par l\'utilisateur');
        return;
    }

    const version = data.latest_version.version;
    const date = formatReleaseDate(data.latest_version.date);
    const message = date
        ? t('Nouvelle version ${version} du ${date} trouvée', { version, date })
        : t('Nouvelle version ${version} trouvée', { version });

    showWarning(message, t('Mise à jour disponible'));
    openUpdateDetailsModal(data);
}

function parseReleaseDate(isoDate) {
    if (typeof isoDate !== 'string' || !isoDate) return null;
    const date = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
    return isNaN(date.getTime()) ? null : date;
}

function dateFormatPreference() {
    const pref = window.userSettings?.date_format;
    if (pref === 'eu' || pref === 'us') return pref;
    const lang = window.TRANSLATIONS?.current_lang || window.userSettings?.language;
    return lang === 'en' ? 'us' : 'eu';
}

// Les dates de release arrivent en ISO « yyyy-mm-dd » : on les affiche dans
// le format choisi dans les préférences. Le texte reformaté ne contient que
// des chiffres et des slashes — sûr pour l'insertion en HTML, comme l'ISO.
function formatReleaseDate(isoDate) {
    const date = parseReleaseDate(isoDate);
    if (!date) return isoDate || '';
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const parts = dateFormatPreference() === 'us' ? [month, day] : [day, month];
    return `${parts[0]}/${parts[1]}/${date.getFullYear()}`;
}

// Liste des nouveautés d'une version. Les champs viennent déjà échappés du
// serveur (options.py : `_text`), l'insertion en HTML est donc sûre.
function changelogSection(version) {
    const changelog = Array.isArray(version.changelog) ? version.changelog : [];
    const releaseDate = formatReleaseDate(version.release_date);
    const title = t('Version ${version}', { version: version.version || '' });
    return `
        <div class="version-changelog">
            <h6>${title}</h6>
            ${releaseDate ? `<div class="release-date">${releaseDate}</div>` : ''}
            ${changelog.length > 0 ? `
                <ul class="changelog-list">
                    ${changelog.map(change => `<li>${change}</li>`).join('')}
                </ul>
            ` : ''}
        </div>
    `;
}

// Interroge les notes embarquées et, s'il y a lieu, les présente. La promesse
// ne se résout qu'à la fermeture de la modale : la vérification automatique
// enchaîne ensuite, sans empiler deux fenêtres.
function checkWhatsNew() {
    return fetch('/api/whats_new')
        .then(response => {
            if (!response.ok) throw new Error(`Erreur HTTP ${response.status}`);
            return response.json();
        })
        .then(data => data?.available ? openWhatsNewModal(data) : false)
        .catch(error => {
            // Hors connexion ou notes absentes : cette information est un plus
            // après mise à jour, jamais une erreur à mettre sous les yeux de
            // l'utilisateur au démarrage.
            console.error('Lecture des nouveautés impossible:', error);
            return false;
        });
}

function acknowledgeWhatsNew() {
    return fetch('/api/whats_new/ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
    }).catch(error => {
        console.error('Acquittement des nouveautés impossible:', error);
    });
}

// Modale montrée au premier lancement d'une version. Elle réutilise le style
// des changelogs de mise à jour, mais n'a ni téléchargement ni version à
// ignorer : seulement lecture, puis acquittement à la fermeture.
function openWhatsNewModal(data) {
    const versions = Array.isArray(data.versions) ? data.versions : [];
    if (!versions.length) return Promise.resolve(false);

    const modalId = 'whatsnew-modal-' + Date.now();
    const shownVersion = versions[0].version || '';
    const modalTitle = t('Nouveautés de la version ${version}', { version: shownVersion });
    const closeLabel = t('C’est parti');

    const modalHTML = `
        <div id="${modalId}" class="modal bs-modal update-modal whatsnew-modal" tabindex="-1">
            <div class="modal-dialog modal-lg modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title text-center w-100">
                            <i class="ti ti-sparkles me-1" aria-hidden="true"></i>
                            ${modalTitle}
                        </h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="${t('Fermer')}"></button>
                    </div>
                    <div class="modal-body">
                        <div class="update-changelog">
                            <div class="changelog-content">
                                ${versions.map(changelogSection).join('')}
                            </div>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button type="button" class="btn btn-primary modal-close" data-bs-dismiss="modal">
                            ${closeLabel}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);
    const modalElement = document.getElementById(modalId);
    const bsModal = getBsModal(modalElement);
    if (!bsModal) {
        console.error("Impossible d'ouvrir la modale des nouveautés : API Bootstrap indisponible");
        modalElement.remove();
        return Promise.resolve(false);
    }

    return new Promise(resolve => {
        modalElement.addEventListener('hidden.bs.modal', () => {
            // L'acquittement suit la fermeture, pas l'ouverture : une application
            // tuée pendant l'affichage reproposera les notes au lancement suivant.
            acknowledgeWhatsNew().finally(() => {
                modalElement.remove();
                resolve(true);
            });
        }, { once: true });
        bsModal.show();
    });
}

// Ouvre la modale (Bootstrap 5) présentant les détails de la mise à jour.
function openUpdateDetailsModal(data) {
    dbgUpdates('[openUpdateDetailsModal] data:', data);

    const currentVersion = data.current_version || '?';
    const latest = data.latest_version;
    const versions = Array.isArray(data.versions) ? data.versions : [];
    const modalId = 'update-details-modal-' + Date.now();

    // Traductions hissées hors du template literal : l'extracteur Babel ne
    // voit pas les t() imbriqués dans les interpolations ${...}.
    const modalTitle = t('🚀 Mise à jour disponible !');
    const currentVersionLabel = t('Version actuelle');
    const latestVersionLabel = t('Dernière version');
    const newFeaturesLabel = t('Nouveautés et améliorations');
    const downloadUpdateLabel = t('Télécharger la mise à jour');
    const otherFormatsLabel = t('Autres formats');
    const portableNoteLabel = t('Version portable détectée : fermez MyGCFlow, remplacez le dossier portable actuel par celui de l’archive décompressée, puis relancez MyGCFlow.exe. Vos données et réglages sont conservés séparément.');
    const linuxNoteLabel = t('Mise à jour Linux : fermez MyGCFlow, décompressez l’archive téléchargée, ouvrez un terminal dans le dossier MyGCFlow obtenu, puis lancez ./install.sh. Le script remplace l’installation dans ~/.local/opt/MyGCFlow ; vos données et réglages sont conservés.');
    const installNoteLabel = latest.download_kind === 'windows-portable'
        ? portableNoteLabel
        : latest.download_kind === 'linux-archive' ? linuxNoteLabel : '';
    const integrityLabel = t('Vérifier le téléchargement');
    const integrityHelpLabel = t('Après téléchargement, comparez cette empreinte à celle calculée par votre système, par exemple avec Get-FileHash sous Windows ou sha256sum sous Linux.');
    const copyHashLabel = t('Copier l’empreinte');
    const skipVersionLabel = t('Ignorer cette version');
    const laterLabel = t('Plus tard');

    const modalHTML = `
        <div id="${modalId}" class="modal bs-modal update-modal" tabindex="-1">
            <div class="modal-dialog modal-lg modal-dialog-centered">
                <div class="modal-content">
                    <div class="modal-header">
                        <h5 class="modal-title text-center w-100">${modalTitle}</h5>
                        <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
                    </div>
                    <div class="modal-body">
                        <div class="update-modal-content">
                            <div class="update-versions">
                                <div class="row">
                                    <div class="col-6 text-center">
                                        <div class="version-card current-version">
                                            <h6>${currentVersionLabel}</h6>
                                            <div class="version-number">${currentVersion}</div>
                                        </div>
                                    </div>
                                    <div class="col-6 text-center">
                                        <div class="version-card latest-version">
                                            <h6>${latestVersionLabel}</h6>
                                            <div class="version-number">${latest.version}</div>
                                            ${latest.date ? `<div class="version-date">${formatReleaseDate(latest.date)}</div>` : ''}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            ${installNoteLabel ? `
                                <div class="update-install-note" role="note">
                                    <i class="ti ti-info-circle" aria-hidden="true"></i>
                                    <p>${installNoteLabel}</p>
                                </div>
                            ` : ''}

                            ${latest.download_sha256 ? `
                                <details class="update-integrity">
                                    <summary>
                                        <i class="ti ti-shield-lock me-1" aria-hidden="true"></i>
                                        ${integrityLabel}
                                    </summary>
                                    <div class="update-integrity-body">
                                        <div class="update-file-name"><code>${latest.download_file_name}</code></div>
                                        <div class="update-hash-row">
                                            <code class="update-hash">${latest.download_sha256}</code>
                                            <button type="button" class="btn btn-sm btn-outline-secondary update-copy-hash" title="${copyHashLabel}" aria-label="${copyHashLabel}">
                                                <i class="ti ti-copy" aria-hidden="true"></i>
                                            </button>
                                        </div>
                                        <p>${integrityHelpLabel}</p>
                                    </div>
                                </details>
                            ` : ''}

                            <div class="update-changelog">
                                <h5>${newFeaturesLabel}</h5>
                                <div class="changelog-content">
                                    ${versions.map(changelogSection).join('')}
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="modal-footer">
                        <div class="update-actions text-center">
                            ${latest.download_url ? `
                                <a href="${latest.download_url}" target="_blank" rel="noopener noreferrer" class="btn btn-success">
                                    <i class="ti ti-download me-1"></i>
                                    ${downloadUpdateLabel}
                                </a>
                            ` : ''}
                            ${latest.release_url && latest.release_url !== latest.download_url ? `
                                <a href="${latest.release_url}" target="_blank" rel="noopener noreferrer" class="btn btn-outline-secondary">
                                    <i class="ti ti-brand-github me-1"></i>
                                    ${otherFormatsLabel}
                                </a>
                            ` : ''}
                            <button type="button" class="btn btn-outline-secondary update-skip" data-bs-dismiss="modal">
                                <i class="ti ti-bell-off me-1"></i>
                                ${skipVersionLabel}
                            </button>
                            <button type="button" class="btn btn-secondary modal-close" data-bs-dismiss="modal">
                                <i class="ti ti-x me-1"></i>
                                ${laterLabel}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // getBsModal() résout l'API Bootstrap via window.tabler (Tabler 1.4.0
    // n'expose pas window.bootstrap) — un appel direct à `new bootstrap.Modal`
    // lèverait une ReferenceError.
    const modalElement = document.getElementById(modalId);
    const bsModal = getBsModal(modalElement);
    if (!bsModal) {
        console.error("Impossible d'ouvrir la modal de mise à jour : API Bootstrap indisponible");
        modalElement.remove();
        return;
    }

    const copyHashButton = modalElement.querySelector('.update-copy-hash');
    if (copyHashButton) {
        copyHashButton.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(latest.download_sha256);
                showSuccess(t('Empreinte copiée'), integrityLabel);
            } catch (_) {
                showError(t('Impossible de copier l’empreinte.'));
            }
        });
    }

    // « Ignorer cette version » : enregistre le numéro côté serveur, seule la
    // vérification automatique le consultera. Le bouton « Vérifier » la
    // proposera toujours, et une version ultérieure passera outre.
    modalElement.querySelector('.update-skip').addEventListener('click', () => {
        saveSettingsPatch({ skipped_update_version: latest.version });
        hideReminder();
        showSuccess(
            t('Vous ne serez plus averti pour cette version.'),
            t('Mise à jour disponible')
        );
    });

    modalElement.addEventListener('hidden.bs.modal', () => modalElement.remove());

    bsModal.show();
    dbgUpdates('[openUpdateDetailsModal] modal ouverte');
}
