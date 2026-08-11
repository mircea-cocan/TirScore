import type { SqlJsStatic } from 'sql.js';
import { type BaseLocale, ouvrirBaseLocale } from './base.js';
import { enregistrer, lireEmplacements } from './persistance.js';

/**
 * Session de travail autonome : la base locale, plus son enregistrement.
 *
 * L'enregistrement est **différé et sérialisé**. Différé, parce que la saisie écrit coup par coup
 * et qu'exporter la base à chaque frappe serait absurde. Sérialisé, parce que deux écritures
 * IndexedDB concurrentes pourraient inverser leur ordre d'arrivée et enregistrer une image
 * périmée par-dessus la fraîche.
 */

/** Assez court pour qu'un changement d'application n'emporte rien, assez long pour grouper. */
const DELAI_ENREGISTREMENT = 400;

export interface SessionLocale {
  base: BaseLocale;
  /** D'où vient la base ouverte — utile pour prévenir l'opérateur d'un repli sur le filet. */
  origine: 'neuve' | 'courant' | 'precedent';
  /** Demande un enregistrement ; les demandes rapprochées n'en font qu'un. */
  planifierEnregistrement(): void;
  /** Force l'enregistrement et attend qu'il soit acquis (avant un export, une fermeture…). */
  enregistrerMaintenant(): Promise<void>;
  fermer(): Promise<void>;
}

export async function ouvrirSessionLocale(
  options: { sqlJs?: SqlJsStatic } = {},
): Promise<SessionLocale> {
  const { base, origine } = await ouvrirLaPlusRecenteValide(options.sqlJs);

  let minuteur: ReturnType<typeof setTimeout> | null = null;
  let enCours: Promise<void> = Promise.resolve();
  let enAttente = false;

  const ecrire = (): Promise<void> => {
    // La chaîne garantit l'ordre : une image ne peut pas doubler la précédente.
    enCours = enCours.then(() => enregistrer(base.exporter()));
    return enCours;
  };

  const planifierEnregistrement = () => {
    enAttente = true;
    if (minuteur) clearTimeout(minuteur);
    minuteur = setTimeout(() => {
      minuteur = null;
      enAttente = false;
      void ecrire();
    }, DELAI_ENREGISTREMENT);
  };

  const enregistrerMaintenant = async () => {
    if (minuteur) {
      clearTimeout(minuteur);
      minuteur = null;
    }
    enAttente = false;
    await ecrire();
  };

  return {
    base,
    origine,
    planifierEnregistrement,
    enregistrerMaintenant,
    async fermer() {
      // Ne jamais fermer sur une écriture en attente : ce sont les derniers coups saisis.
      if (enAttente) await enregistrerMaintenant();
      else await enCours;
      base.fermer();
    },
  };
}

/**
 * Ouvre l'image la plus récente qui s'ouvre réellement.
 *
 * Un enregistrement interrompu laisse des octets illisibles ; on retombe alors sur l'emplacement
 * précédent plutôt que de repartir d'une base vide, ce qui perdrait la journée au lieu d'une
 * poignée de secondes.
 */
async function ouvrirLaPlusRecenteValide(
  sqlJs: SqlJsStatic | undefined,
): Promise<{ base: BaseLocale; origine: SessionLocale['origine'] }> {
  const emplacements = await lireEmplacements().catch(() => ({ courant: null, precedent: null }));

  const candidats: { donnees: Uint8Array; origine: SessionLocale['origine'] }[] = [];
  if (emplacements.courant) candidats.push({ donnees: emplacements.courant, origine: 'courant' });
  if (emplacements.precedent) {
    candidats.push({ donnees: emplacements.precedent, origine: 'precedent' });
  }

  for (const candidat of candidats) {
    try {
      const base = await ouvrirBaseLocale({ sqlJs, donnees: candidat.donnees });
      return { base, origine: candidat.origine };
    } catch {
      // Image illisible : on essaie la suivante.
    }
  }

  return { base: await ouvrirBaseLocale({ sqlJs }), origine: 'neuve' };
}
