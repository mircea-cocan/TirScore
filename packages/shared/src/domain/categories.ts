/**
 * Catégories d'âge.
 *
 * La catégorie n'est jamais stockée : elle est dérivée de l'année de naissance du tireur et de
 * l'année de référence de la compétition (§4.2, §5.5).
 *
 * ⚠️ Point ouvert §9 du document technique : la table exacte des tranches d'âge FFTir évolue avec
 * les règlements. La table ci-dessous est un point de départ **à confirmer** contre le règlement en
 * vigueur avant la première compétition. Elle est volontairement isolée dans cette constante :
 * la mettre à jour ne demande aucun changement de logique.
 */

export interface TrancheAge {
  code: string;
  libelle: string;
  /** Âge minimal inclus. */
  ageMin: number;
  /** Âge maximal inclus ; `null` = pas de borne haute. */
  ageMax: number | null;
}

/** À vérifier — cf. §9 « Table exacte des tranches d'âge FFTir ». */
export const TRANCHES_AGE_FFTIR: readonly TrancheAge[] = [
  { code: 'POUSSIN', libelle: 'Poussin', ageMin: 0, ageMax: 9 },
  { code: 'BENJAMIN', libelle: 'Benjamin', ageMin: 10, ageMax: 11 },
  { code: 'MINIME', libelle: 'Minime', ageMin: 12, ageMax: 13 },
  { code: 'CADET', libelle: 'Cadet', ageMin: 14, ageMax: 16 },
  { code: 'JUNIOR', libelle: 'Junior', ageMin: 17, ageMax: 20 },
  { code: 'SENIOR_1', libelle: 'Senior 1', ageMin: 21, ageMax: 49 },
  { code: 'SENIOR_2', libelle: 'Senior 2', ageMin: 50, ageMax: 59 },
  { code: 'SENIOR_3', libelle: 'Senior 3', ageMin: 60, ageMax: null },
];

/**
 * Âge « sportif » : différence des millésimes, conformément à l'usage FFTir
 * (la catégorie vaut pour toute la saison, pas à la date anniversaire).
 *
 * C'est la seule chose que le domaine ait jamais demandée à la naissance d'un tireur : le jour et
 * le mois ne sont donc ni saisis ni stockés (§4.2).
 */
export function ageSportif(anneeNaissance: number, anneeReference: number): number {
  return anneeReference - anneeNaissance;
}

export function trancheAge(
  anneeNaissance: number,
  anneeReference: number,
  tranches: readonly TrancheAge[] = TRANCHES_AGE_FFTIR,
): TrancheAge {
  const age = ageSportif(anneeNaissance, anneeReference);
  const tranche = tranches.find((t) => age >= t.ageMin && (t.ageMax === null || age <= t.ageMax));
  if (!tranche) {
    throw new Error(`Aucune tranche d'âge ne couvre l'âge ${age} ans`);
  }
  return tranche;
}
