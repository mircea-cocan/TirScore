import { horodatageLocal } from './match-actif.js';

/**
 * Génération du calendrier d'une compétition.
 *
 * Les matchs internes reviennent à un rythme régulier — mensuel, parfois bimestriel, le week-end
 * (§1 de la conception). Les créer un par un est fastidieux et source d'oublis ; on les engendre.
 *
 * Fonction pure sur des horodatages locaux `YYYY-MM-DDTHH:mm`, testable sans base ni fuseau.
 */

export const PERIODICITES = ['hebdomadaire', 'bimensuelle', 'mensuelle', 'bimestrielle'] as const;
export type Periodicite = (typeof PERIODICITES)[number];

export const LIBELLE_PERIODICITE: Record<Periodicite, string> = {
  hebdomadaire: 'Toutes les semaines',
  bimensuelle: 'Toutes les deux semaines',
  mensuelle: 'Tous les mois',
  bimestrielle: 'Tous les deux mois',
};

/** Dernier jour du mois, pour ramener un quantième qui n'existe pas. */
function dernierJourDuMois(annee: number, mois: number): number {
  return new Date(annee, mois + 1, 0).getDate();
}

/**
 * Ajoute des mois en conservant le quantième — ramené au dernier jour quand il n'existe pas.
 * Sans cette précaution, un 31 janvier + 1 mois déborderait sur le 3 mars.
 */
function ajouterMois(date: Date, mois: number): Date {
  const quantieme = date.getDate();
  const vise = new Date(date);
  vise.setDate(1);
  vise.setMonth(vise.getMonth() + mois);
  vise.setDate(Math.min(quantieme, dernierJourDuMois(vise.getFullYear(), vise.getMonth())));
  return vise;
}

/**
 * Échéance de rang `rang`, calculée **depuis la première** et non depuis la précédente.
 *
 * De proche en proche, la correction du quantième dériverait : un 31 janvier ramené au 28 février
 * servirait de base à mars, qui tomberait au 28 au lieu du 31. Le calendrier se définit par
 * rapport à sa date d'origine.
 */
function echeance(origine: Date, rang: number, periodicite: Periodicite): Date {
  switch (periodicite) {
    case 'hebdomadaire':
    case 'bimensuelle': {
      const jours = (periodicite === 'hebdomadaire' ? 7 : 14) * rang;
      const date = new Date(origine);
      date.setDate(date.getDate() + jours);
      return date;
    }
    case 'mensuelle':
      return ajouterMois(origine, rang);
    case 'bimestrielle':
      return ajouterMois(origine, 2 * rang);
  }
}

/** Analyse un horodatage local `YYYY-MM-DDTHH:mm` sans passer par le fuseau UTC. */
export function analyserMomentLocal(moment: string): Date {
  const correspondance = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(moment);
  if (!correspondance) {
    throw new Error(`Moment invalide : « ${moment} » (attendu YYYY-MM-DDTHH:mm)`);
  }
  const [, annee, mois, jour, heure, minute] = correspondance;
  return new Date(Number(annee), Number(mois) - 1, Number(jour), Number(heure), Number(minute));
}

/**
 * Suite de `nbMatchs` moments, à partir de `premierMoment`, espacés selon la périodicité.
 * L'heure du premier match est conservée pour tous les suivants.
 */
export function genererCalendrier(
  premierMoment: string,
  nbMatchs: number,
  periodicite: Periodicite,
): string[] {
  if (nbMatchs < 1) return [];

  const origine = analyserMomentLocal(premierMoment);
  return Array.from({ length: nbMatchs }, (_, rang) =>
    horodatageLocal(echeance(origine, rang, periodicite)),
  );
}
