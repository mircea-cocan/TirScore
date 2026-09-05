import type { FamilleScore, RegleMouche, ScoringConfig } from '../domain/config.js';
import { MOUCHE_AUCUNE } from '../domain/config.js';

/**
 * Fabriques de `scoring_config` pour les cas courants, et catalogue de départ.
 *
 * Le paramétrage fin reste à préciser type de série par type de série (§9). Ces fabriques évitent
 * de réécrire à la main les mêmes JSON dans le seed, les tests et l'écran d'administration.
 */

/**
 * Anneaux entiers de 0 à `max` (ISSF 10 m, TAR, armes anciennes).
 *
 * La mouche y est **saisie** par défaut : sur une cible entière, la valeur ne peut pas la coder.
 */
export function precisionAnneaux(options?: {
  max?: number;
  mouche?: RegleMouche;
  seuilDix?: number | null;
}): ScoringConfig {
  const max = options?.max ?? 10;
  return {
    valeurs: { type: 'intervalle', min: 0, max, pas: 1 },
    bareme: { type: 'identite' },
    mouche: options?.mouche ?? { type: 'saisie', valeurMinimale: max },
    seuilDix: options?.seuilDix ?? max,
    tempsRequis: false,
  };
}

/** Anneaux décimaux de 0 à 10.9 (finales ISSF) : ici la valeur code le centre, la mouche se déduit. */
export function precisionDecimale(): ScoringConfig {
  return {
    valeurs: { type: 'intervalle', min: 0, max: 10.9, pas: 0.1 },
    bareme: { type: 'identite' },
    mouche: { type: 'deduite', seuil: 10.9 },
    seuilDix: 10,
    tempsRequis: false,
  };
}

/** Comptage : cible touchée = `valeurTouche` points, sinon 0 (plateaux, gongs). */
export function comptageTouche(valeurTouche = 1): ScoringConfig {
  return {
    valeurs: { type: 'enumeration', valeurs: [0, 1] },
    bareme: { type: 'touche', valeurTouche, seuilTouche: 1 },
    mouche: MOUCHE_AUCUNE,
    seuilDix: null,
    tempsRequis: false,
  };
}

/** Hit factor (TSV) : zones A/C/D avec barème par table, temps porté par la série. */
export function hitFactorZones(table: Record<string, number> = { '0': 0, '2': 2, '3': 3, '5': 5 }) {
  return {
    valeurs: { type: 'enumeration' as const, valeurs: Object.keys(table).map(Number) },
    bareme: { type: 'table' as const, table, defaut: 0 },
    mouche: MOUCHE_AUCUNE,
    seuilDix: null,
    tempsRequis: true,
  } satisfies ScoringConfig;
}

/** Définition d'un type de série du catalogue, avant insertion en base. */
export interface TypeSerieStandard {
  nom: string;
  familleScore: FamilleScore;
  cible: string | null;
  nbCoups: number;
  nbCoupsRetenus: number | null;
  scoringConfig: ScoringConfig;
}

/**
 * Catalogue de départ. Ajouter une variante = ajouter une entrée ici (ou via l'administration),
 * sans toucher au moteur de score.
 */
export const TYPES_SERIE_STANDARDS: readonly TypeSerieStandard[] = [
  {
    /**
     * Anneaux entiers : l'anneau intérieur est une zone distincte qu'une valeur de 0 à 10 ne permet
     * pas de coder — un 10 mouche et un 10 ordinaire s'écrivent tous deux « 10 ». La mouche se
     * saisit donc à côté de la valeur, sur les coups à 10.
     */
    nom: 'ISSF 10 m — série de 10',
    familleScore: 'precision',
    cible: 'C10',
    nbCoups: 10,
    nbCoupsRetenus: null,
    scoringConfig: precisionAnneaux({ seuilDix: 10 }),
  },
  {
    nom: 'ISSF finale — série décimale de 5',
    familleScore: 'precision',
    cible: 'C10 décimale',
    nbCoups: 5,
    nbCoupsRetenus: null,
    scoringConfig: precisionDecimale(),
  },
  {
    // Cas TAR : on tire plus de coups qu'il n'en compte, les meilleurs sont retenus (§4.2).
    // Mouche saisie pour la même raison que l'ISSF entier.
    nom: 'TAR — 13 coups dont 10 retenus',
    familleScore: 'precision',
    cible: 'C50',
    nbCoups: 13,
    nbCoupsRetenus: 10,
    scoringConfig: precisionAnneaux({ seuilDix: 10 }),
  },
  {
    nom: 'Armes anciennes — série de 13 dont 10 retenus',
    familleScore: 'precision',
    cible: 'D80',
    nbCoups: 13,
    nbCoupsRetenus: 10,
    scoringConfig: precisionAnneaux({ seuilDix: 10 }),
  },
  {
    nom: 'Plateaux — série de 25',
    familleScore: 'comptage',
    cible: 'Plateau',
    nbCoups: 25,
    nbCoupsRetenus: null,
    scoringConfig: comptageTouche(1),
  },
  {
    nom: '5 gongs',
    familleScore: 'comptage',
    cible: 'Gong',
    nbCoups: 5,
    nbCoupsRetenus: null,
    scoringConfig: comptageTouche(20),
  },
  {
    nom: 'TSV — exercice chronométré',
    familleScore: 'hit_factor',
    cible: 'Cible TSV (A/C/D)',
    nbCoups: 12,
    nbCoupsRetenus: null,
    scoringConfig: hitFactorZones(),
  },
];
