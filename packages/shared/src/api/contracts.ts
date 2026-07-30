import { z } from 'zod';
import {
  classementConfigSchema,
  familleScoreSchema,
  scoringConfigSchema,
  sexeSchema,
  typeCompetitionSchema,
} from '../domain/config.js';

/**
 * Contrats d'entrée/sortie de l'API (§6). Partagés entre le serveur (validation Fastify) et le
 * client (typage des appels) : une seule définition, pas de divergence possible.
 */

export const idParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

// ---------------------------------------------------------------------------
// Référentiel
// ---------------------------------------------------------------------------

export const clubCreationSchema = z.object({
  nom: z.string().min(1).max(120),
  affiliation: z.string().max(40).nullable().default(null),
});
export type ClubCreation = z.infer<typeof clubCreationSchema>;

export const tireurCreationSchema = z.object({
  licence: z.string().min(1).max(30),
  nom: z.string().min(1).max(80),
  prenom: z.string().min(1).max(80),
  sexe: sexeSchema,
  dateNaissance: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue au format YYYY-MM-DD'),
  clubId: z.number().int().positive(),
});
export type TireurCreation = z.infer<typeof tireurCreationSchema>;

export const standCreationSchema = z.object({
  nom: z.string().min(1).max(80),
  distance: z.number().int().positive(),
  /** Crée d'office les postes numérotés de 1 à N. */
  nbPostes: z.number().int().positive().max(200).optional(),
});
export type StandCreation = z.infer<typeof standCreationSchema>;

export const typeSerieCreationSchema = z.object({
  nom: z.string().min(1).max(120),
  familleScore: familleScoreSchema,
  cible: z.string().max(80).nullable().default(null),
  nbCoups: z.number().int().positive().max(500),
  nbCoupsRetenus: z.number().int().positive().max(500).nullable().default(null),
  scoringConfig: scoringConfigSchema,
});
export type TypeSerieCreation = z.infer<typeof typeSerieCreationSchema>;

export const disciplineCreationSchema = z.object({
  nom: z.string().min(1).max(120),
  /** Enchaînement ordonné des types de série ; l'ordre est celui du tableau. */
  typesSerieIds: z.array(z.number().int().positive()).min(1),
});
export type DisciplineCreation = z.infer<typeof disciplineCreationSchema>;

// ---------------------------------------------------------------------------
// Compétitions, matchs, engagements
// ---------------------------------------------------------------------------

export const competitionCreationSchema = z.object({
  nom: z.string().min(1).max(120),
  type: typeCompetitionSchema,
  annee: z.number().int().min(1900).max(2200),
  classementConfig: classementConfigSchema,
});
export type CompetitionCreation = z.infer<typeof competitionCreationSchema>;

export const matchCreationSchema = z.object({
  competitionId: z.number().int().positive(),
  standId: z.number().int().positive(),
  moment: z.string().min(10).max(25),
  libelleCreneau: z.string().max(60).nullable().default(null),
  /** Disciplines proposées par le match (1..N). */
  disciplinesIds: z.array(z.number().int().positive()).min(1),
});
export type MatchCreation = z.infer<typeof matchCreationSchema>;

export const engagementCreationSchema = z.object({
  tireurId: z.number().int().positive(),
  disciplineId: z.number().int().positive(),
  posteId: z.number().int().positive(),
  relais: z.number().int().positive().nullable().default(null),
});
export type EngagementCreation = z.infer<typeof engagementCreationSchema>;

// ---------------------------------------------------------------------------
// Saisie d'une série — le geste central du smartphone (§6.1, §6.2)
// ---------------------------------------------------------------------------

export const soumissionSerieSchema = z.object({
  /** Valeurs brutes dans l'ordre de tir ; `null` = emplacement laissé vide. */
  valeurs: z.array(z.number().nullable()).min(1).max(500),
  /** Requis pour la famille `hit_factor`, interdit ailleurs. */
  temps: z.number().positive().nullable().default(null),
  /**
   * Jeton de concurrence optimiste (§6.3). Absent ⇒ pas de contrôle de version :
   * utile pour un premier envoi, à fournir pour toute correction.
   */
  version: z.number().int().nonnegative().optional(),
});
export type SoumissionSerie = z.infer<typeof soumissionSerieSchema>;

export const serieParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
  ordre: z.coerce.number().int().positive(),
});

// ---------------------------------------------------------------------------
// Classement
// ---------------------------------------------------------------------------

export const classementQuerySchema = z.object({
  discipline: z.coerce.number().int().positive(),
});

// ---------------------------------------------------------------------------
// Erreurs
// ---------------------------------------------------------------------------

export const erreurApiSchema = z.object({
  erreur: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});
export type ErreurApi = z.infer<typeof erreurApiSchema>;
