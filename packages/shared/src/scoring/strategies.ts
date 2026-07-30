import type { FamilleScore, ScoringConfig } from '../domain/config.js';
import type { CoupCalcule, SerieCalculee, SerieSaisie } from '../domain/types.js';
import { pointsDuCoup } from './bareme.js';
import { arrondir, nbDecimales, sommeExacte } from './nombres.js';

/**
 * Stratégie de score (§5.3).
 *
 * Les trois familles partagent le même squelette — coup → série → engagement — et ne diffèrent
 * que par le calcul des points et l'agrégation. Le paramétrage fin (valeurs, barème, seuils) vit
 * dans `type_serie.scoring_config` : ajouter une variante ne demande pas de nouvelle stratégie.
 */
export interface ScoringStrategy {
  readonly famille: FamilleScore;

  /** Points d'un coup, à partir de sa valeur brute saisie. */
  pointsDuCoup(valeur: number | null, config: ScoringConfig): number;

  /**
   * Total de la série.
   * `points` = somme brute des coups retenus ; `total` = valeur comparable de la série
   * (identique à `points`, sauf pour le hit factor où l'on divise par le temps).
   */
  totalSerie(
    coupsRetenus: readonly CoupCalcule[],
    serie: SerieSaisie,
  ): { points: number; total: number };

  /** Total de l'engagement, par agrégation des séries (§5.2). */
  totalEngagement(series: readonly SerieCalculee[]): number;

  /** Anomalies bloquant le calcul (temps manquant, etc.). Vide = série calculable. */
  anomalies(serie: SerieSaisie): string[];
}

/** Précision par échelle de la série : 0 pour les anneaux entiers, 1 en finale décimale. */
function decimalesDeSerie(coups: readonly CoupCalcule[]): number {
  return coups.reduce((max, c) => Math.max(max, nbDecimales(c.points)), 0);
}

/** Somme des points des coups retenus, à l'échelle décimale de la série. */
function sommePoints(coups: readonly CoupCalcule[]): number {
  return arrondir(sommeExacte(coups.map((c) => c.points)), decimalesDeSerie(coups));
}

/**
 * `precision` — tir aux anneaux (ISSF, TAR, armes anciennes).
 * Le barème transforme la valeur en points ; le total du match est la somme des séries.
 */
export const strategiePrecision: ScoringStrategy = {
  famille: 'precision',
  pointsDuCoup,
  totalSerie(coupsRetenus) {
    const points = sommePoints(coupsRetenus);
    return { points, total: points };
  },
  totalEngagement(series) {
    return arrondir(sommeExacte(series.map((s) => s.total)), 1);
  },
  anomalies() {
    return [];
  },
};

/**
 * `comptage` — plateaux, gongs : « touché = valeur configurable, sinon 0 ».
 * Les points sont entiers ; le total du match est la somme des séries.
 */
export const strategieComptage: ScoringStrategy = {
  famille: 'comptage',
  pointsDuCoup,
  totalSerie(coupsRetenus) {
    const points = sommeExacte(coupsRetenus.map((c) => c.points));
    return { points, total: points };
  },
  totalEngagement(series) {
    return sommeExacte(series.map((s) => s.total));
  },
  anomalies() {
    return [];
  },
};

/** Décimales conservées sur un hit factor. */
export const DECIMALES_HIT_FACTOR = 4;

/**
 * `hit_factor` — TSV : points ÷ temps, le temps étant porté par la série (§5.3).
 *
 * Point ouvert §9 : si une « phase » doit porter un temps global, il faudra introduire un
 * regroupement de séries. Le total de l'engagement est ici la somme des hit factors des séries.
 */
export const strategieHitFactor: ScoringStrategy = {
  famille: 'hit_factor',
  pointsDuCoup,
  totalSerie(coupsRetenus, serie) {
    const points = sommeExacte(coupsRetenus.map((c) => c.points));
    const temps = serie.temps;
    if (temps === null || temps <= 0) return { points, total: 0 };
    return { points, total: arrondir(points / temps, DECIMALES_HIT_FACTOR) };
  },
  totalEngagement(series) {
    return arrondir(sommeExacte(series.map((s) => s.total)), DECIMALES_HIT_FACTOR);
  },
  anomalies(serie) {
    const complete = serie.coups.every((c) => c.valeur !== null);
    if (complete && (serie.temps === null || serie.temps <= 0)) {
      return [`Série ${serie.ordre} : temps manquant ou nul, hit factor incalculable`];
    }
    return [];
  },
};

const STRATEGIES: Record<FamilleScore, ScoringStrategy> = {
  precision: strategiePrecision,
  comptage: strategieComptage,
  hit_factor: strategieHitFactor,
};

export function strategiePour(famille: FamilleScore): ScoringStrategy {
  return STRATEGIES[famille];
}
