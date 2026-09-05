import type { CritereDepartage, DepartConfig, RegleMouche } from '../domain/config.js';
import { CRITERES_DEPARTAGE_DEFAUT } from '../domain/config.js';
import type {
  CoupCalcule,
  DisciplineComplete,
  PhaseCalculee,
  ResultatEngagement,
  SerieCalculee,
  SerieSaisie,
  TypeSerie,
} from '../domain/types.js';
import { estDix, estMouche, moucheAutorisee, pointsDuCoup, valeurAutorisee } from './bareme.js';
import { sommeExacte } from './nombres.js';
import { strategiePour } from './strategies.js';

/**
 * Moteur de score (§5).
 *
 * Seule `coup.valeur` est saisie ; tout le reste est calculé par remontée :
 *   coup.valeur ─(barème)─▶ points du coup ─(règle de série)─▶ total de série
 *   ─(règle du match)─▶ total de l'engagement
 *
 * Le calcul est déterministe et rejouable à partir des seuls coups. Aucune dépendance à la base
 * ni à HTTP : ce module est testable unitairement tel quel.
 */

// ---------------------------------------------------------------------------
// 5.1 — Génération de la structure
// ---------------------------------------------------------------------------

/**
 * Crée les séries d'un engagement et leurs emplacements de coups vides, depuis l'enchaînement
 * ordonné de types de série de la discipline. Cette structure n'est jamais saisie à la main (§4.3).
 */
export function genererStructure(discipline: DisciplineComplete): SerieSaisie[] {
  const enchainement = [...discipline.typesSerie].sort((a, b) => a.ordre - b.ordre);
  return enchainement.map(({ ordre, typeSerie, phase }) => ({
    ordre,
    typeSerie,
    temps: null,
    phase,
    coups: Array.from({ length: typeSerie.nbCoups }, (_, i) => ({
      ordre: i + 1,
      valeur: null,
      mouche: false,
    })),
  }));
}

// ---------------------------------------------------------------------------
// 5.2 — Remontée du calcul
// ---------------------------------------------------------------------------

/**
 * Sélectionne les coups retenus.
 * `nbCoupsRetenus` non nul (cas TAR) ⇒ on ne garde que les N meilleurs coups renseignés.
 */
function marquerCoupsRetenus(coups: CoupCalcule[], typeSerie: TypeSerie): CoupCalcule[] {
  const limite = typeSerie.nbCoupsRetenus;
  if (limite === null || limite >= coups.length) return coups;

  const renseignes = coups.filter((c) => c.valeur !== null);
  const meilleurs = new Set(
    [...renseignes]
      .sort((a, b) => b.points - a.points || a.ordre - b.ordre)
      .slice(0, limite)
      .map((c) => c.ordre),
  );
  return coups.map((coup) => ({ ...coup, retenu: meilleurs.has(coup.ordre) }));
}

/** Calcule une série : points de chaque coup, coups retenus, total, 10 et mouches. */
export function calculerSerie(serie: SerieSaisie): SerieCalculee {
  const { typeSerie } = serie;
  const config = typeSerie.scoringConfig;
  const strategie = strategiePour(typeSerie.familleScore);

  const coupsBruts: CoupCalcule[] = [...serie.coups]
    .sort((a, b) => a.ordre - b.ordre)
    .map((coup) => ({
      ordre: coup.ordre,
      valeur: coup.valeur,
      points: strategie.pointsDuCoup(coup.valeur, config),
      retenu: true,
      estMouche: estMouche(coup, config),
      estDix: estDix(coup.valeur, config),
    }));

  const coups = marquerCoupsRetenus(coupsBruts, typeSerie);
  const retenus = coups.filter((c) => c.retenu && c.valeur !== null);
  const { points, total } = strategie.totalSerie(retenus, serie);

  return {
    ordre: serie.ordre,
    typeSerieId: typeSerie.id,
    nom: typeSerie.nom,
    famille: typeSerie.familleScore,
    total,
    points,
    temps: serie.temps,
    // Les 10 et les mouches ne se comptent que sur les coups retenus : ils servent le départage.
    nbDix: retenus.filter((c) => c.estDix).length,
    nbMouches: retenus.filter((c) => c.estMouche).length,
    complete: coups.length === typeSerie.nbCoups && coups.every((c) => c.valeur !== null),
    phase: serie.phase,
    coups,
  };
}

/**
 * Sous-totaux par phase (§9).
 *
 * L'agrégation suit la famille de score, comme celle du match : sommer des hit factors n'a pas le
 * même sens que sommer des anneaux. Une discipline sans phases renvoie une liste vide.
 */
export function phasesDe(series: readonly SerieCalculee[]): PhaseCalculee[] {
  const parPhase = new Map<number, SerieCalculee[]>();

  for (const serie of series) {
    if (!serie.phase) continue;
    const liste = parPhase.get(serie.phase.ordre);
    if (liste) liste.push(serie);
    else parPhase.set(serie.phase.ordre, [serie]);
  }

  return [...parPhase.entries()]
    .sort(([a], [b]) => a - b)
    .map(([ordre, seriesDeLaPhase]) => {
      const strategie = strategiePour(seriesDeLaPhase[0]!.famille);
      return {
        nom: seriesDeLaPhase[0]!.phase!.nom,
        ordre,
        total: strategie.totalEngagement(seriesDeLaPhase),
        ordresSeries: seriesDeLaPhase.map((s) => s.ordre),
        nbDix: seriesDeLaPhase.reduce((n, s) => n + s.nbDix, 0),
        nbMouches: seriesDeLaPhase.reduce((n, s) => n + s.nbMouches, 0),
        nbSeries: seriesDeLaPhase.length,
        nbSeriesCompletes: seriesDeLaPhase.filter((s) => s.complete).length,
        complete: seriesDeLaPhase.every((s) => s.complete),
      };
    });
}

/** Calcule un engagement complet : séries, total et valeurs de départage. */
export function calculerEngagement(series: readonly SerieSaisie[]): ResultatEngagement {
  const ordonnees = [...series].sort((a, b) => a.ordre - b.ordre);
  const calculees = ordonnees.map(calculerSerie);

  // L'agrégation du match suit la famille du premier type de série ; une discipline mêlant
  // plusieurs familles n'est pas un cas prévu par la conception (une discipline = une famille).
  const famille = calculees[0]?.famille ?? 'precision';
  const strategie = strategiePour(famille);

  const total = strategie.totalEngagement(calculees);
  const complete = calculees.length > 0 && calculees.every((s) => s.complete);

  return {
    total,
    series: calculees,
    phases: phasesDe(calculees),
    departConfig: departageDe(calculees),
    complete,
  };
}

/** Anomalies empêchant un calcul fiable (temps manquant en hit factor, structure vide…). */
export function anomaliesEngagement(series: readonly SerieSaisie[]): string[] {
  if (series.length === 0) return ['Engagement sans série : structure non générée'];
  return series.flatMap((serie) => strategiePour(serie.typeSerie.familleScore).anomalies(serie));
}

// ---------------------------------------------------------------------------
// 5.2 / 5.4 — Départage
// ---------------------------------------------------------------------------

/** Valeurs de départage recalculées, mises en cache dans `engagement.depart_config`. */
export function departageDe(series: readonly SerieCalculee[]): DepartConfig {
  const completes = series.filter((s) => s.complete);
  const derniere = completes.at(-1);
  return {
    nbDix: series.reduce((n, s) => n + s.nbDix, 0),
    nbMouches: series.reduce((n, s) => n + s.nbMouches, 0),
    totauxSeries: series.map((s) => s.total),
    derniereSerie: derniere?.total ?? null,
  };
}

export interface EngagementComparable {
  total: number;
  departConfig: DepartConfig | null;
}

/**
 * Comparateur de classement : total décroissant, puis critères ordonnés de départage (§5.5).
 * Retourne < 0 si `a` est mieux classé que `b` — utilisable directement dans `Array.sort`.
 */
export function comparerEngagements(
  a: EngagementComparable,
  b: EngagementComparable,
  criteres: readonly CritereDepartage[] = CRITERES_DEPARTAGE_DEFAUT,
): number {
  if (a.total !== b.total) return b.total - a.total;

  for (const critere of criteres) {
    const ecart = comparerCritere(critere, a.departConfig, b.departConfig);
    if (ecart !== 0) return ecart;
  }
  return 0;
}

function comparerCritere(
  critere: CritereDepartage,
  a: DepartConfig | null,
  b: DepartConfig | null,
): number {
  if (a === null || b === null) return 0;
  switch (critere) {
    case 'nb_mouches':
      return b.nbMouches - a.nbMouches;
    case 'nb_dix':
      return b.nbDix - a.nbDix;
    case 'derniere_serie':
      return (b.derniereSerie ?? 0) - (a.derniereSerie ?? 0);
    case 'series_decroissantes': {
      // Séries triées décroissantes, comparées une à une : usage ISSF classique.
      const triA = [...a.totauxSeries].sort((x, y) => y - x);
      const triB = [...b.totauxSeries].sort((x, y) => y - x);
      const longueur = Math.max(triA.length, triB.length);
      for (let i = 0; i < longueur; i += 1) {
        const ecart = (triB[i] ?? 0) - (triA[i] ?? 0);
        if (ecart !== 0) return ecart;
      }
      return 0;
    }
  }
}

// ---------------------------------------------------------------------------
// Validation de la saisie d'une série
// ---------------------------------------------------------------------------

export interface ErreurSaisie {
  ordre: number | null;
  message: string;
}

/** Pourquoi une mouche est refusée sur ce coup — le message dit quoi corriger, pas seulement quoi. */
function refusDeMouche(nomTypeSerie: string, regle: RegleMouche, valeur: number | null): string {
  if (regle.type !== 'saisie') {
    return `Le type de série « ${nomTypeSerie} » ne saisit pas la mouche`;
  }
  if (valeur === null) return 'Mouche posée sur un emplacement de coup resté vide';
  return `Mouche impossible sur un coup à ${valeur} : « ${nomTypeSerie} » l'attend à partir de ${regle.valeurMinimale}`;
}

/**
 * Vérifie une soumission de série avant écriture : nombre de coups, domaine des valeurs et mouches.
 * Les valeurs `null` (emplacement laissé vide) sont acceptées : la saisie peut être partielle.
 */
export function validerSaisieSerie(
  typeSerie: TypeSerie,
  valeurs: readonly (number | null)[],
  temps: number | null = null,
  mouches: readonly boolean[] = [],
): ErreurSaisie[] {
  const erreurs: ErreurSaisie[] = [];

  if (valeurs.length !== typeSerie.nbCoups) {
    erreurs.push({
      ordre: null,
      message: `${valeurs.length} coup(s) soumis pour un type de série qui en attend ${typeSerie.nbCoups}`,
    });
  }

  if (mouches.length > 0 && mouches.length !== valeurs.length) {
    erreurs.push({
      ordre: null,
      message: `${mouches.length} mouche(s) soumise(s) pour ${valeurs.length} coup(s)`,
    });
  }

  valeurs.forEach((valeur, index) => {
    if (valeur === null) return;
    if (!valeurAutorisee(valeur, typeSerie.scoringConfig.valeurs)) {
      erreurs.push({
        ordre: index + 1,
        message: `Valeur ${valeur} hors du domaine autorisé pour « ${typeSerie.nom} »`,
      });
    }
  });

  // Un drapeau qu'on accepterait sans le compter serait pire qu'un refus : la feuille du tireur
  // afficherait une mouche que le départage ignore.
  mouches.forEach((mouche, index) => {
    const valeur = valeurs[index] ?? null;
    if (!mouche || moucheAutorisee(valeur, typeSerie.scoringConfig)) return;
    const regle = typeSerie.scoringConfig.mouche;
    erreurs.push({ ordre: index + 1, message: refusDeMouche(typeSerie.nom, regle, valeur) });
  });

  if (typeSerie.scoringConfig.tempsRequis && temps !== null && temps <= 0) {
    erreurs.push({ ordre: null, message: 'Le temps de la série doit être strictement positif' });
  }
  if (!typeSerie.scoringConfig.tempsRequis && temps !== null) {
    erreurs.push({
      ordre: null,
      message: `Le type de série « ${typeSerie.nom} » ne porte pas de temps`,
    });
  }

  return erreurs;
}

/** Total d'une liste de scores, exposé pour les vues d'ensemble (feuille de match). */
export function totalDeSeries(series: readonly SerieCalculee[]): number {
  return sommeExacte(series.map((s) => s.total));
}

export { pointsDuCoup };
