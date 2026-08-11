/**
 * Persistance de la base locale (§4.3 de la conception de l'application autonome).
 *
 * `sql.js` tient la base en mémoire : sans écriture explicite, fermer l'onglet perd la journée.
 * Après chaque mutation, l'image de la base part donc dans IndexedDB.
 *
 * Deux emplacements en alternance, jamais un seul : une écriture interrompue — batterie à plat,
 * onglet tué par le système — laisserait un enregistrement tronqué, et une base tronquée ne
 * s'ouvre pas. L'emplacement précédent est le filet.
 */

const NOM_BASE = 'tirscore-autonome';
const MAGASIN = 'base';
const COURANT = 'courant';
const PRECEDENT = 'precedent';

export interface Emplacements {
  courant: Uint8Array | null;
  precedent: Uint8Array | null;
}

function ouvrirIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resoudre, rejeter) => {
    const demande = indexedDB.open(NOM_BASE, 1);
    demande.onupgradeneeded = () => {
      if (!demande.result.objectStoreNames.contains(MAGASIN)) {
        demande.result.createObjectStore(MAGASIN);
      }
    };
    demande.onsuccess = () => resoudre(demande.result);
    demande.onerror = () => rejeter(demande.error ?? new Error('IndexedDB inaccessible'));
  });
}

function finDeTransaction(transaction: IDBTransaction): Promise<void> {
  return new Promise((resoudre, rejeter) => {
    transaction.oncomplete = () => resoudre();
    transaction.onabort = () => rejeter(transaction.error ?? new Error('Écriture interrompue'));
    transaction.onerror = () => rejeter(transaction.error ?? new Error('Écriture refusée'));
  });
}

function resultat<T>(demande: IDBRequest<T>): Promise<T> {
  return new Promise((resoudre, rejeter) => {
    demande.onsuccess = () => resoudre(demande.result);
    demande.onerror = () => rejeter(demande.error ?? new Error('Lecture refusée'));
  });
}

/** Les deux images enregistrées, la plus récente d'abord. */
export async function lireEmplacements(): Promise<Emplacements> {
  const idb = await ouvrirIndexedDb();
  try {
    const magasin = idb.transaction(MAGASIN, 'readonly').objectStore(MAGASIN);
    const [courant, precedent] = await Promise.all([
      resultat<Uint8Array | undefined>(magasin.get(COURANT)),
      resultat<Uint8Array | undefined>(magasin.get(PRECEDENT)),
    ]);
    return { courant: courant ?? null, precedent: precedent ?? null };
  } finally {
    idb.close();
  }
}

/**
 * Enregistre une nouvelle image, l'ancienne devenant le filet.
 *
 * La rotation et l'écriture sont dans **une seule transaction** : à aucun instant les deux
 * emplacements ne peuvent être invalides en même temps.
 */
export async function enregistrer(octets: Uint8Array): Promise<void> {
  const idb = await ouvrirIndexedDb();
  try {
    const transaction = idb.transaction(MAGASIN, 'readwrite');
    const magasin = transaction.objectStore(MAGASIN);

    const ancien = await resultat<Uint8Array | undefined>(magasin.get(COURANT));
    if (ancien) magasin.put(ancien, PRECEDENT);
    magasin.put(octets, COURANT);

    await finDeTransaction(transaction);
  } finally {
    idb.close();
  }
}

/** Efface la base locale — remise à zéro de l'appareil, une fois les résultats transférés. */
export async function effacer(): Promise<void> {
  const idb = await ouvrirIndexedDb();
  try {
    const transaction = idb.transaction(MAGASIN, 'readwrite');
    transaction.objectStore(MAGASIN).clear();
    await finDeTransaction(transaction);
  } finally {
    idb.close();
  }
}
