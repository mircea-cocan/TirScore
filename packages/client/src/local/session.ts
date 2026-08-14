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
  /**
   * Renonce définitivement à enregistrer cette session.
   *
   * Sert quand l'image en mémoire ne doit surtout **pas** être écrite : après avoir restauré une
   * sauvegarde, la base courante est périmée, et la laisser partir dans IndexedDB écraserait la
   * sauvegarde qu'on vient d'y déposer. Le repli sur `pagehide` suffirait à provoquer cet écrasement.
   */
  abandonner(): void;
  fermer(): Promise<void>;
}

export async function ouvrirSessionLocale(
  options: { sqlJs?: SqlJsStatic } = {},
): Promise<SessionLocale> {
  const { base, origine } = await ouvrirLaPlusRecenteValide(options.sqlJs);

  let minuteur: ReturnType<typeof setTimeout> | null = null;
  let enCours: Promise<void> = Promise.resolve();
  let enAttente = false;
  let abandonnee = false;

  const annulerLeReport = () => {
    if (minuteur) clearTimeout(minuteur);
    minuteur = null;
    enAttente = false;
  };

  const ecrire = (): Promise<void> => {
    if (abandonnee) return enCours;
    // La chaîne garantit l'ordre : une image ne peut pas doubler la précédente.
    enCours = enCours.then(() => enregistrer(base.exporter()));
    return enCours;
  };

  const planifierEnregistrement = () => {
    if (abandonnee) return;
    enAttente = true;
    if (minuteur) clearTimeout(minuteur);
    minuteur = setTimeout(() => {
      minuteur = null;
      enAttente = false;
      void ecrire();
    }, DELAI_ENREGISTREMENT);
  };

  const enregistrerMaintenant = async () => {
    annulerLeReport();
    await ecrire();
  };

  return {
    base,
    origine,
    planifierEnregistrement,
    enregistrerMaintenant,
    abandonner() {
      abandonnee = true;
      annulerLeReport();
    },
    async fermer() {
      // Ne jamais fermer sur une écriture en attente : ce sont les derniers coups saisis.
      if (enAttente) await enregistrerMaintenant();
      else await enCours;
      base.fermer();
    },
  };
}

/**
 * Recharge la page, mais **jamais avant que l'image ne soit enregistrée**.
 *
 * La base vit en mémoire et son écriture est différée : un `window.location.reload()` lancé dans la
 * foulée d'une écriture détruit la page — donc la base — avant que le minuteur n'ait servi. Tout ce
 * qui précède est alors perdu sans le moindre message. C'est ce qui est arrivé au transfert direct :
 * l'import réussissait, puis disparaissait avec la page qui l'avait reçu.
 *
 * Toute navigation destructrice du mode autonome doit donc passer par ici, et par nulle part
 * ailleurs. Le rechargement est injectable pour que ce contrat soit testable.
 */
export async function rechargerApresEnregistrement(
  session: SessionLocale | null,
  recharger: () => void = () => window.location.reload(),
): Promise<void> {
  if (session) await session.enregistrerMaintenant();
  recharger();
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
