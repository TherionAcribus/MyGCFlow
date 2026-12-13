// File d'écriture du document des tableaux de bord (/api/dashboards).
//
// Sans elle, deux enregistrements pouvaient partir en parallèle : le plus
// ancien, réponse arrivée en dernier, écrasait le plus récent sur le disque.
// Ici une seule requête est en vol ; toute modification pendant le vol est
// renvoyée ensuite — c'est la version la plus récente qui gagne.
//
// `send(doc, rev)` est fourni par l'appelant et résout :
//   { ok: true, rev }      écrit ; `rev` devient la base des envois suivants
//   { ok: 'conflict' }     révision serveur différente (autre onglet) —
//                          le document reste en file, l'appelant arbitre
//   { ok: false }          réseau ou refus — le document reste en file
//
// En cas d'échec ou de conflit, `push` résout avec ce résultat et le
// document n'est PAS perdu : il reste `queued`, renvoyé au `push` suivant.

// Identité et ordre causal des PUT d'un même chargement de page. Le writer
// est régénéré à chaque chargement ; `seq` avance à chaque envoi tenté, file
// normale et keepalive compris (les trous laissés par un envoi qui n'atteint
// pas le réseau ne gênent pas : seul l'ordre compte).
export function createWriteSequencer(writer = globalThis.crypto?.randomUUID?.()
    ?? `writer-${Date.now()}-${Math.random().toString(36).slice(2)}`) {
    let seq = 0;
    return {
        writer,
        headers(rev) {
            seq += 1;
            return { 'Content-Type': 'application/json',
                     'X-Dashboard-Rev': rev === null ? 'none' : rev,
                     'X-Dashboard-Writer': writer,
                     'X-Dashboard-Seq': String(seq) };
        },
    };
}

export function createSaveQueue(send) {
    let queued = null;   // document en attente (le plus récent)
    let baseRev = null;  // révision du fichier connue au moment du push
    let running = null;  // promesse de vidange en cours

    async function drain() {
        while (queued !== null) {
            const doc = queued;
            queued = null;
            const result = await send(doc, baseRev);
            if (result && result.ok === true) {
                baseRev = result.rev;
                continue;
            }
            queued = doc;
            return result;
        }
        return { ok: true, rev: baseRev };
    }

    return {
        // Enfile `doc` ; `rev` est la base de comparaison envoyée au serveur.
        // Résout quand la file est vide, ou dès le premier échec/conflit.
        push(doc, rev = baseRev) {
            queued = doc;
            baseRev = rev;
            if (!running) running = drain().finally(() => { running = null; });
            return running;
        },
        // Un document est-il encore à écrire (en file ou en vol) ?
        get pending() {
            return queued !== null || running !== null;
        },
        // Révision adoptée sans écriture (après un GET ou un conflit).
        setRev(rev) {
            baseRev = rev;
        },
    };
}

// Sauvegarde de secours à la fermeture de la page (`fetch` keepalive). Le
// navigateur refuse un envoi keepalive de plus de 64 Kio (en-têtes compris) :
// la promesse échoue, rien n'est écrit, sans un mot. Le document entier peut
// dépasser cette limite (jusqu'à 20 tableaux de 24 graphiques, ~480 octets
// par graphique) ; il part alors réduit au tableau affiché — c'est lui que
// touchent les modifications débouncées encore en attente (période globale).
// Les couleurs du document (`themes`, `theme`, quelques Kio) l'accompagnent :
// un thème modifié juste avant la fermeture ne se perd pas. Renvoie { url, body } ou null (même le tableau seul est trop gros).
export const KEEPALIVE_MAX_BYTES = 60 * 1024;

const byteLength = (text) => new TextEncoder().encode(text).length;

export function closingSaveRequest(doc, { maxBytes = KEEPALIVE_MAX_BYTES } = {}) {
    if (!doc) return null;
    const whole = JSON.stringify(doc);
    if (byteLength(whole) <= maxBytes) return { url: '/api/dashboards', body: whole };
    const dashboard = (doc.dashboards || []).find((d) => d.id === doc.active) || doc.dashboards?.[0];
    if (!dashboard) return null;
    const one = JSON.stringify({ dashboard, active: dashboard.id, themes: doc.themes || [], theme: doc.theme ?? null });
    if (byteLength(one) > maxBytes) return null;
    return { url: '/api/dashboards/' + encodeURIComponent(dashboard.id), body: one };
}
