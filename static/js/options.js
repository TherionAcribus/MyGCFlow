import * as pkg from './index.js';
import { CONFIG } from './init.js';
import { showSuccess, showError, showWarning } from './notifications.js';
import { saveSettingsPatch } from './settings_api.mjs';
import { getBsModal } from './ui_bootstrap.js';

// Flag de debug local (cf. DEBUG_MAPGL dans mapgl.js).
// Passer à true pour tracer la vérification de version et l'ouverture de la modale.
const DEBUG_OPTIONS = false;
const dbgOptions = (...args) => { if (DEBUG_OPTIONS) console.log(...args); };

// Traductions de la modale et des toasts de mise à jour : chaînes françaises
// passées par pkg.t() (catalogue gettext JS servi par /js_translations.js).

export function checkVersionInit(){
    const enabled = pkg.options.options.checkVersion;
    if (enabled === true || enabled === 'true') {
        checkVersion("init");
    }
}

const SITE_BASE_URL = 'https://www.detourgeocaching.com/app/GCMap/';

export function openHomePage(){
    const currentLang = getCurrentLanguage();
    const homeUrls = {
        // Pas de page allemande sur le site : l'anglais est le meilleur repli.
        'de': `${SITE_BASE_URL}en.html`,
        'en': `${SITE_BASE_URL}en.html`,
        'fr': SITE_BASE_URL
    };

    const url = homeUrls[currentLang] || homeUrls['fr'];
    window.open(url, '_blank');
}

// `mode` distingue la vérification automatique du démarrage ("init") de celle
// demandée par l'utilisateur. Le serveur en tire deux différences : la première
// est espacée dans le temps et respecte la version ignorée, la seconde vérifie
// toujours. Côté client, seule la seconde signale « vous êtes à jour » ou une
// erreur : au démarrage, un échec réseau ne doit pas se voir.
export function checkVersion(mode="manual"){
    fetch(`${CONFIG.BASE_URL}/check_version?mode=${encodeURIComponent(mode)}`)
    .then(response => {
        if (!response.ok) {
            throw new Error(`Erreur HTTP ${response.status}: ${response.statusText}`);
        }
        return response.json();
    })
    .then(data => {
        dbgOptions("[checkVersion] mode:", mode, "| données API:", data);
        displayCheckVersion(data, mode);
    })
    .catch(error => {
        console.error('Erreur lors de la vérification de version:', error);
        if (mode === "manual") {
            showError(
                pkg.t('Impossible de vérifier les mises à jour. Vérifiez votre connexion.'),
                pkg.t('Erreur de vérification')
            );
        }
    });
}

function displayCheckVersion(data, mode){
    dbgOptions("[displayCheckVersion] mode:", mode, "| data:", data);

    const manual = mode !== "init";

    if (data.error === true) {
        // Erreur réseau ou serveur : visible seulement si l'utilisateur a demandé
        // la vérification. Au démarrage, elle reste dans les journaux serveur.
        if (manual) {
            showError(
                pkg.t('Impossible de vérifier les mises à jour. Vérifiez votre connexion.'),
                pkg.t('Erreur de vérification')
            );
        }
        return;
    }

    if (data.checked === false) {
        // Vérification reportée (moins de 24 h depuis la précédente). Ce cas ne
        // se produit qu'au démarrage : rien à afficher.
        dbgOptions("[displayCheckVersion] vérification reportée");
        return;
    }

    if (!data.update_available) {
        if (manual) {
            showSuccess(pkg.t('Votre application est à jour'), pkg.t('Version actuelle'));
        }
        return;
    }

    if (data.skipped && !manual) {
        // L'utilisateur a demandé à ne plus être averti pour cette version-là.
        dbgOptions("[displayCheckVersion] version ignorée par l'utilisateur");
        return;
    }

    const version = data.latest_version.version;
    const date = formatReleaseDate(data.latest_version.date);
    const message = date
        ? pkg.t('Nouvelle version ${version} du ${date} trouvée', { version, date })
        : pkg.t('Nouvelle version ${version} trouvée', { version });

    showWarning(message, pkg.t('Mise à jour disponible'));
    openUpdateDetailsModal(data);
}

function normalizeLanguage(lang) {
    if (!lang) return null;
    const lower = `${lang}`.toLowerCase();
    if (lower.startsWith('fr')) return 'fr';
    if (lower.startsWith('en')) return 'en';
    if (lower.startsWith('de')) return 'de';
    return null;
}

function getLanguageFromCookie() {
    const cookie = document.cookie.split(';').map(part => part.trim()).find(part => part.startsWith('mygcflow_lang='));
    if (!cookie) return null;
    return cookie.split('=')[1];
}

// Fonction pour récupérer la langue actuelle en utilisant les préférences persistées
function getCurrentLanguage() {
    const urlParams = new URLSearchParams(window.location.search);
    const langParam = urlParams.get('lang');

    const sources = [
        langParam,
        localStorage.getItem('selectedLanguage'),
        getLanguageFromCookie(),
        window.TRANSLATIONS && window.TRANSLATIONS.current_lang
    ];

    for (const source of sources) {
        const normalized = normalizeLanguage(source);
        if (normalized) {
            return normalized;
        }
    }

    const browserLang = normalizeLanguage(navigator.language || navigator.userLanguage);
    return browserLang || 'fr';
}

// Les dates de release arrivent en ISO « yyyy-mm-dd » : on les affiche dans
// le format choisi dans les préférences. Le texte reformaté ne contient que
// des chiffres et des slashes — sûr pour l'insertion en HTML, comme l'ISO.
function formatReleaseDate(isoDate) {
    const d = pkg.parseLocalDate?.(isoDate);
    const formatted = d ? pkg.formatDateDisplay?.(d) : '';
    return formatted || (isoDate || '');
}

// Liste des nouveautés d'une version. Les champs viennent déjà échappés du
// serveur (options.py : `_text`), l'insertion en HTML est donc sûre.
function changelogSection(version) {
    const changelog = Array.isArray(version.changelog) ? version.changelog : [];
    const releaseDate = formatReleaseDate(version.release_date);
    return `
        <div class="version-changelog">
            <h6>Version ${version.version || ''}</h6>
            ${releaseDate ? `<div class="release-date">${releaseDate}</div>` : ''}
            ${changelog.length > 0 ? `
                <ul class="changelog-list">
                    ${changelog.map(change => `<li>${change}</li>`).join('')}
                </ul>
            ` : ''}
        </div>
    `;
}

// Ouvre la modale (Bootstrap 5) présentant les détails de la mise à jour
function openUpdateDetailsModal(data) {
    dbgOptions("[openUpdateDetailsModal] data:", data);

    const currentVersion = data.current_version || "?";
    const latest = data.latest_version;
    const versions = Array.isArray(data.versions) ? data.versions : [];
    const modalId = 'update-details-modal-' + Date.now();

    // Traductions hissées hors du template literal : l'extracteur Babel ne
    // voit pas les pkg.t() imbriqués dans les interpolations ${...}.
    const modalTitle = pkg.t('🚀 Mise à jour disponible !');
    const currentVersionLabel = pkg.t('Version actuelle');
    const latestVersionLabel = pkg.t('Dernière version');
    const newFeaturesLabel = pkg.t('Nouveautés et améliorations');
    const downloadUpdateLabel = pkg.t('Télécharger la mise à jour');
    const skipVersionLabel = pkg.t('Ignorer cette version');
    const laterLabel = pkg.t('Plus tard');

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

    // Initialiser et ouvrir la modal Bootstrap 5.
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

    // « Ignorer cette version » : enregistre le numéro côté serveur, seule la
    // vérification automatique le consultera. Le bouton « Vérifier » la
    // proposera toujours, et une version ultérieure passera outre.
    modalElement.querySelector('.update-skip').addEventListener('click', () => {
        saveSettingsPatch({ skipped_update_version: latest.version });
        showSuccess(
            pkg.t('Vous ne serez plus averti pour cette version.'),
            pkg.t('Mise à jour disponible')
        );
    });

    modalElement.addEventListener('hidden.bs.modal', () => modalElement.remove());

    bsModal.show();
    dbgOptions("[openUpdateDetailsModal] modal ouverte");
}
