import * as pkg from './index.js';
import {
    checkVersion as runVersionCheck,
    checkVersionInit as runVersionCheckInit,
} from './update_checker.mjs';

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

export function checkVersionInit(){
    runVersionCheckInit(pkg.options.options.checkVersion);
}

export function checkVersion(mode="manual"){
    return runVersionCheck(mode);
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
