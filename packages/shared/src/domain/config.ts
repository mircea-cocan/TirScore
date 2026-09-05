import { z } from 'zod';

/**
 * Contrats Zod des colonnes `*_config` stockées en JSON (§4.2 du document technique).
 *
 * Toute la variabilité métier (valeurs saisissables, barème saisie → points, règle de mouche,
 * règles de classement) vit dans ces objets : ajouter une variante de discipline consiste à
 * créer un type de série, pas à toucher au code.
 */

// ---------------------------------------------------------------------------
// Familles de score (§5.3)
// ---------------------------------------------------------------------------

export const FAMILLES_SCORE = ['precision', 'comptage', 'hit_factor'] as const;
export const familleScoreSchema = z.enum(FAMILLES_SCORE);
export type FamilleScore = z.infer<typeof familleScoreSchema>;

// ---------------------------------------------------------------------------
// Domaine des valeurs saisissables
// ---------------------------------------------------------------------------

/** Liste explicite de valeurs : ex. `[0, 20]` pour un gong, `[0, 1]` pour touché/manqué. */
export const valeursEnumerationSchema = z.object({
  type: z.literal('enumeration'),
  valeurs: z.array(z.number()).min(1),
});

/** Intervalle régulier : ex. anneaux 0→10 au pas de 1, finale ISSF 0→10.9 au pas de 0.1. */
export const valeursIntervalleSchema = z.object({
  type: z.literal('intervalle'),
  min: z.number(),
  max: z.number(),
  pas: z.number().positive().default(1),
});

export const valeursAutoriseesSchema = z.discriminatedUnion('type', [
  valeursEnumerationSchema,
  valeursIntervalleSchema,
]);
export type ValeursAutorisees = z.infer<typeof valeursAutoriseesSchema>;

// ---------------------------------------------------------------------------
// Barème : conversion valeur brute saisie → points
// ---------------------------------------------------------------------------

/** Les points valent la valeur saisie (anneaux entiers ou décimaux). */
export const baremeIdentiteSchema = z.object({ type: z.literal('identite') });

/** Table explicite valeur → points, pour les barèmes non linéaires. */
export const baremeTableSchema = z.object({
  type: z.literal('table'),
  table: z.record(z.string(), z.number()),
  /** Points attribués à une valeur absente de la table. */
  defaut: z.number().default(0),
});

/**
 * Barème de comptage : « touché = valeur configurable, sinon 0 » (§5.3).
 * Un coup est touché lorsque sa valeur brute atteint `seuilTouche`.
 */
export const baremeToucheSchema = z.object({
  type: z.literal('touche'),
  valeurTouche: z.number(),
  seuilTouche: z.number().default(1),
});

export const baremeSchema = z.discriminatedUnion('type', [
  baremeIdentiteSchema,
  baremeTableSchema,
  baremeToucheSchema,
]);
export type Bareme = z.infer<typeof baremeSchema>;

// ---------------------------------------------------------------------------
// scoring_config — paramétrage d'un type de série
// ---------------------------------------------------------------------------

/**
 * Règle de mouche / centre d'un type de série.
 *
 * Deux cas irréductibles l'un à l'autre. Sur une cible décimale, la valeur **code** déjà le centre
 * (10.9 ISSF) : la mouche se déduit. Sur une cible à anneaux entiers (C50, C10), un 10 mouche et un
 * 10 ordinaire s'écrivent tous deux « 10 » : la mouche est une **information complémentaire portée
 * par le coup**, pas un anneau supplémentaire — aucun seuil ne peut la retrouver.
 */
export const moucheAucuneSchema = z.object({ type: z.literal('aucune') });

export const moucheDeduiteSchema = z.object({
  type: z.literal('deduite'),
  /** Valeur brute à partir de laquelle le coup est une mouche. */
  seuil: z.number(),
});

export const moucheSaisieSchema = z.object({
  type: z.literal('saisie'),
  /** Valeur minimale d'un coup pouvant porter la mouche ; `null` ⇒ n'importe laquelle. */
  valeurMinimale: z.number().nullable().default(null),
});

export const moucheSchema = z.discriminatedUnion('type', [
  moucheAucuneSchema,
  moucheDeduiteSchema,
  moucheSaisieSchema,
]);
export type RegleMouche = z.infer<typeof moucheSchema>;

export const MOUCHE_AUCUNE: RegleMouche = { type: 'aucune' };

const scoringConfigObjet = z.object({
  valeurs: valeursAutoriseesSchema,
  bareme: baremeSchema,
  /** Comment se détermine la mouche / le centre : pas du tout, par seuil, ou à la saisie. */
  mouche: moucheSchema.default(MOUCHE_AUCUNE),
  /**
   * Valeur brute à partir de laquelle le coup compte comme un « 10 » pour le départage.
   * `null` ⇒ notion non applicable (comptage, hit factor).
   */
  seuilDix: z.number().nullable().default(null),
  /** Le temps de la série est requis (famille `hit_factor`). */
  tempsRequis: z.boolean().default(false),
});

/**
 * Traduction des `scoring_config` écrits avant la règle de mouche : ils portent un `seuilMouche`.
 *
 * Le comportement est **reconduit à l'identique**, sans deviner l'intention : un seuil devient un
 * seuil. Repasser un type de série sur cible entière en mouche saisie est une décision d'écran
 * d'administration, pas une inférence de schéma.
 */
function migrerSeuilMouche(brut: unknown): unknown {
  if (typeof brut !== 'object' || brut === null) return brut;
  const objet = brut as Record<string, unknown>;
  if ('mouche' in objet || !('seuilMouche' in objet)) return brut;

  const { seuilMouche, ...reste } = objet;
  return {
    ...reste,
    mouche:
      typeof seuilMouche === 'number' ? { type: 'deduite', seuil: seuilMouche } : MOUCHE_AUCUNE,
  };
}

export const scoringConfigSchema = z.preprocess(migrerSeuilMouche, scoringConfigObjet);
export type ScoringConfig = z.infer<typeof scoringConfigSchema>;

// ---------------------------------------------------------------------------
// depart_config — résultats de départage recalculés et mis en cache (§5.2, §5.4)
// ---------------------------------------------------------------------------

export const CRITERES_DEPARTAGE = [
  'nb_mouches',
  'nb_dix',
  'derniere_serie',
  'series_decroissantes',
] as const;
export const critereDepartageSchema = z.enum(CRITERES_DEPARTAGE);
export type CritereDepartage = z.infer<typeof critereDepartageSchema>;

/** Ordre par défaut des critères, appliqué à égalité de total. */
export const CRITERES_DEPARTAGE_DEFAUT: readonly CritereDepartage[] = [
  'nb_mouches',
  'nb_dix',
  'derniere_serie',
  'series_decroissantes',
];

export const departConfigSchema = z.object({
  nbDix: z.number().int().nonnegative(),
  nbMouches: z.number().int().nonnegative(),
  /** Totaux de série dans l'ordre de tir. */
  totauxSeries: z.array(z.number()),
  /** Total de la dernière série tirée, `null` si aucune série complète. */
  derniereSerie: z.number().nullable(),
});
export type DepartConfig = z.infer<typeof departConfigSchema>;

// ---------------------------------------------------------------------------
// classement_config — règle de classement portée par la compétition (§5.5)
// ---------------------------------------------------------------------------

export const AXES_CATEGORIE = ['sexe', 'age'] as const;
export const axeCategorieSchema = z.enum(AXES_CATEGORIE);
export type AxeCategorie = z.infer<typeof axeCategorieSchema>;

export const OPERATIONS_AGREGATION = ['somme', 'moyenne', 'meilleur'] as const;
export const operationAgregationSchema = z.enum(OPERATIONS_AGREGATION);
export type OperationAgregation = z.infer<typeof operationAgregationSchema>;

export const classementConfigSchema = z.object({
  /** Axes de découpage actifs : aucun, sexe, âge, ou sexe × âge. */
  axes: z.array(axeCategorieSchema).default([]),
  agregation: z.object({
    /** Nombre de matchs retenus ; sert aussi de seuil d'éligibilité (§5.5). */
    n: z.number().int().positive(),
    operation: operationAgregationSchema,
  }),
  /**
   * Seuil minimal de participations. Absent ⇒ égal à `agregation.n`.
   * En dessous, le tireur est non classé (« NC ») et affiché en bas.
   */
  seuilParticipations: z.number().int().nonnegative().nullable().default(null),
  criteresDepartage: z.array(critereDepartageSchema).default([...CRITERES_DEPARTAGE_DEFAUT]),
});
export type ClassementConfig = z.infer<typeof classementConfigSchema>;

// ---------------------------------------------------------------------------
// Divers énumérés du référentiel
// ---------------------------------------------------------------------------

export const SEXES = ['H', 'F'] as const;
export const sexeSchema = z.enum(SEXES);
export type Sexe = z.infer<typeof sexeSchema>;

/**
 * Millésime de naissance d'un tireur — seule chose dont la catégorie d'âge ait besoin (§4.2).
 *
 * Bornes larges et fixes plutôt qu'« année courante » : un schéma qui lit l'horloge au chargement
 * du module rendrait les tests dépendants de la date. La borne utile est celle du champ de saisie.
 */
export const anneeNaissanceSchema = z
  .number()
  .int('Année de naissance attendue en millésime, ex. 1992')
  .min(1900, 'Année de naissance attendue entre 1900 et 2100')
  .max(2100, 'Année de naissance attendue entre 1900 et 2100');

export const TYPES_COMPETITION = ['interne', 'interclub'] as const;
export const typeCompetitionSchema = z.enum(TYPES_COMPETITION);
export type TypeCompetition = z.infer<typeof typeCompetitionSchema>;
