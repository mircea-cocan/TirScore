import type { SoumissionSerie } from '@tirscore/shared';
import { api, ErreurApi, type ReponseSoumission } from './client.js';

/**
 * File locale des séries non confirmées (§6.3).
 *
 * En pas de tir, le réseau peut manquer une poignée de secondes. La série saisie est d'abord
 * déposée en IndexedDB, puis rejouée jusqu'à confirmation du serveur. La soumission étant
 * idempotente sur `(engagement, ordre)`, un rejeu ne duplique jamais rien.
 */

const BASE_NOM = 'tirscore';
const MAGASIN = 'series-en-attente';

export interface SerieEnAttente {
  /** Clé naturelle : une seule entrée en attente par série. */
  cle: string;
  engagementId: number;
  ordre: number;
  soumission: SoumissionSerie;
  depuis: number;
  tentatives: number;
}

function cleDe(engagementId: number, ordre: number): string {
  return `${engagementId}:${ordre}`;
}

function ouvrir(): Promise<IDBDatabase> {
  return new Promise((resoudre, rejeter) => {
    const requete = indexedDB.open(BASE_NOM, 1);
    requete.onupgradeneeded = () => {
      const base = requete.result;
      if (!base.objectStoreNames.contains(MAGASIN)) {
        base.createObjectStore(MAGASIN, { keyPath: 'cle' });
      }
    };
    requete.onsuccess = () => resoudre(requete.result);
    requete.onerror = () => rejeter(requete.error);
  });
}

function transaction<T>(
  mode: IDBTransactionMode,
  action: (magasin: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return ouvrir().then(
    (base) =>
      new Promise<T>((resoudre, rejeter) => {
        const tx = base.transaction(MAGASIN, mode);
        const requete = action(tx.objectStore(MAGASIN));
        requete.onsuccess = () => resoudre(requete.result);
        requete.onerror = () => rejeter(requete.error);
        tx.oncomplete = () => base.close();
      }),
  );
}

export async function deposer(
  engagementId: number,
  ordre: number,
  soumission: SoumissionSerie,
): Promise<void> {
  const entree: SerieEnAttente = {
    cle: cleDe(engagementId, ordre),
    engagementId,
    ordre,
    soumission,
    depuis: Date.now(),
    tentatives: 0,
  };
  await transaction('readwrite', (magasin) => magasin.put(entree));
}

export async function retirer(engagementId: number, ordre: number): Promise<void> {
  await transaction('readwrite', (magasin) => magasin.delete(cleDe(engagementId, ordre)));
}

export async function enAttente(): Promise<SerieEnAttente[]> {
  return transaction<SerieEnAttente[]>('readonly', (magasin) => magasin.getAll());
}

/**
 * Rejoue les séries en attente. Renvoie le nombre d'envois confirmés.
 *
 * Un rejet définitif du serveur (saisie invalide, version obsolète) sort l'entrée de la file :
 * insister n'y changerait rien, c'est à l'opérateur de reprendre la saisie.
 */
export async function rejouer(): Promise<{ confirmees: number; abandonnees: number }> {
  let confirmees = 0;
  let abandonnees = 0;

  for (const entree of await enAttente()) {
    try {
      await api.engagements.soumettreSerie(entree.engagementId, entree.ordre, entree.soumission);
      await retirer(entree.engagementId, entree.ordre);
      confirmees += 1;
    } catch (erreur) {
      const definitif = erreur instanceof ErreurApi && erreur.statut >= 400 && erreur.statut < 500;
      if (definitif) {
        await retirer(entree.engagementId, entree.ordre);
        abandonnees += 1;
      }
      // Erreur réseau ou 5xx : on garde l'entrée pour le prochain passage.
    }
  }

  return { confirmees, abandonnees };
}

/**
 * Envoi d'une série avec filet : dépôt local, tentative immédiate, rejeu à la reconnexion.
 * C'est le point d'entrée que l'écran de saisie doit utiliser.
 *
 * La réponse du serveur est remontée quand elle existe : elle porte le nouveau jeton de version et
 * les totaux recalculés, dont l'écran a besoin pour enchaîner sans relire tout l'engagement.
 */
export async function envoyerSerie(
  engagementId: number,
  ordre: number,
  soumission: SoumissionSerie,
): Promise<{ confirmee: boolean; reponse: ReponseSoumission | null }> {
  await deposer(engagementId, ordre, soumission);
  try {
    const reponse = await api.engagements.soumettreSerie(engagementId, ordre, soumission);
    await retirer(engagementId, ordre);
    return { confirmee: true, reponse };
  } catch (erreur) {
    if (erreur instanceof ErreurApi && erreur.statut >= 400 && erreur.statut < 500) {
      await retirer(engagementId, ordre);
      throw erreur;
    }
    return { confirmee: false, reponse: null };
  }
}

/** À appeler une fois au démarrage de l'application. */
export function surveillerReconnexion(): () => void {
  const auRetour = () => void rejouer();
  window.addEventListener('online', auRetour);
  return () => window.removeEventListener('online', auRetour);
}
