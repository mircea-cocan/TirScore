import { z } from 'zod';
import {
  anneeNaissanceSchema,
  classementConfigSchema,
  familleScoreSchema,
  scoringConfigSchema,
  sexeSchema,
  typeCompetitionSchema,
} from '../domain/config.js';
import { phaseSchema } from './contracts.js';

/**
 * Documents d'échange de configuration.
 *
 * Un club prépare son catalogue sur un poste, l'emporte sur le Pi ; deux clubs qui organisent la
 * même compétition partagent leurs disciplines. Ces documents servent aussi de sauvegarde
 * lisible du paramétrage, à côté de la copie du fichier SQLite.
 *
 * **Tout est référencé par nom, jamais par identifiant** : les `id` d'une instance n'ont aucun
 * sens dans une autre.
 */

/** Version du format. À incrémenter le jour où une lecture ancienne cesserait d'être correcte. */
export const VERSION_DOCUMENT = 1;

const enTete = {
  version: z.literal(VERSION_DOCUMENT),
  /** Horodatage d'export, purement informatif. */
  exporteLe: z.string().optional(),
};

// ---------------------------------------------------------------------------
// Disciplines : catalogue des types de série et enchaînements
// ---------------------------------------------------------------------------

export const typeSerieDocumentSchema = z.object({
  nom: z.string().min(1).max(120),
  familleScore: familleScoreSchema,
  cible: z.string().max(80).nullable().default(null),
  nbCoups: z.number().int().positive().max(500),
  nbCoupsRetenus: z.number().int().positive().max(500).nullable().default(null),
  scoringConfig: scoringConfigSchema,
});
export type TypeSerieDocument = z.infer<typeof typeSerieDocumentSchema>;

export const disciplineDocumentSchema = z.object({
  nom: z.string().min(1).max(120),
  /** Noms des types de série, dans l'ordre de tir. */
  typesSerie: z.array(z.string().min(1)).min(1),
  /** Découpage en tranches consécutives ; absent ⇒ discipline non découpée. */
  phases: z.array(phaseSchema).optional(),
  /**
   * Rangs des séries saisies avec la suivante (§6.2), désignées par leur position dans
   * `typesSerie`. Absent ⇒ une série par saisie ; les documents antérieurs restent donc lisibles.
   */
  appariements: z.array(z.number().int().positive()).optional(),
});
export type DisciplineDocument = z.infer<typeof disciplineDocumentSchema>;

export const documentDisciplinesSchema = z.object({
  format: z.literal('tirscore.disciplines'),
  ...enTete,
  typesSerie: z.array(typeSerieDocumentSchema),
  disciplines: z.array(disciplineDocumentSchema),
});
export type DocumentDisciplines = z.infer<typeof documentDisciplinesSchema>;

// ---------------------------------------------------------------------------
// Stands et postes
// ---------------------------------------------------------------------------

export const standDocumentSchema = z.object({
  nom: z.string().min(1).max(80),
  distance: z.number().int().positive(),
  nbPostes: z.number().int().min(0).max(200),
});
export type StandDocument = z.infer<typeof standDocumentSchema>;

export const documentStandsSchema = z.object({
  format: z.literal('tirscore.stands'),
  ...enTete,
  stands: z.array(standDocumentSchema),
});
export type DocumentStands = z.infer<typeof documentStandsSchema>;

// ---------------------------------------------------------------------------
// Tireurs et clubs
// ---------------------------------------------------------------------------

export const clubDocumentSchema = z.object({
  nom: z.string().min(1).max(120),
  affiliation: z.string().max(40).nullable().default(null),
});
export type ClubDocument = z.infer<typeof clubDocumentSchema>;

/**
 * Un tireur est identifié par sa **licence**, pas par son nom : c'est l'identifiant métier posé
 * par la conception, et deux homonymes sont parfaitement possibles dans un club.
 */
export const tireurDocumentSchema = z.object({
  licence: z.string().min(1).max(30),
  nom: z.string().min(1).max(80),
  prenom: z.string().min(1).max(80),
  sexe: sexeSchema,
  anneeNaissance: anneeNaissanceSchema,
  /** Nom du club de rattachement, qui doit exister ou figurer dans le document. */
  club: z.string().min(1).max(120),
});
export type TireurDocument = z.infer<typeof tireurDocumentSchema>;

export const documentTireursSchema = z.object({
  format: z.literal('tirscore.tireurs'),
  ...enTete,
  clubs: z.array(clubDocumentSchema),
  tireurs: z.array(tireurDocumentSchema),
});
export type DocumentTireurs = z.infer<typeof documentTireursSchema>;

// ---------------------------------------------------------------------------
// Compétition complète
// ---------------------------------------------------------------------------

/** Une série telle qu'elle a été tirée : ses valeurs brutes, ses mouches, et son temps s'il y en a un. */
export const serieDocumentSchema = z.object({
  ordre: z.number().int().positive(),
  temps: z.number().positive().nullable().default(null),
  /** Valeurs dans l'ordre de tir ; `null` = emplacement resté vide. */
  valeurs: z.array(z.number().nullable()),
  /**
   * Mouches alignées sur `valeurs`, omises quand la série n'en porte aucune.
   * Absent ⇒ aucune mouche : les documents antérieurs restent donc lisibles.
   */
  mouches: z.array(z.boolean()).optional(),
});
export type SerieDocument = z.infer<typeof serieDocumentSchema>;

export const engagementDocumentSchema = z.object({
  /** Licence du tireur : l'identifiant métier, seul stable d'une instance à l'autre. */
  licence: z.string().min(1).max(30),
  discipline: z.string().min(1).max(120),
  /** Numéro du poste dans le stand du match, pas son identifiant. */
  poste: z.number().int().positive(),
  relais: z.number().int().positive().nullable().default(null),
  series: z.array(serieDocumentSchema).default([]),
});
export type EngagementDocument = z.infer<typeof engagementDocumentSchema>;

/** Un match se reconnaît à son couple (stand, moment) : un stand à un instant donné. */
export const matchDocumentSchema = z.object({
  stand: z.string().min(1).max(80),
  moment: z.string().min(10).max(25),
  libelleCreneau: z.string().max(60).nullable().default(null),
  disciplines: z.array(z.string().min(1)).min(1),
  engagements: z.array(engagementDocumentSchema).default([]),
});
export type MatchDocument = z.infer<typeof matchDocumentSchema>;

export const competitionDocumentSchema = z.object({
  nom: z.string().min(1).max(120),
  type: typeCompetitionSchema,
  annee: z.number().int().min(1900).max(2200),
  classementConfig: classementConfigSchema,
});

/**
 * Document autoportant d'une compétition : elle, **tout le catalogue du club**, et ses résultats.
 *
 * Il sert à archiver une saison, à la reprendre sur une autre instance, à transmettre les résultats
 * d'un interclub — et à emporter la compétition sur l'appareil autonome. C'est ce dernier usage qui
 * commande le périmètre : le référentiel embarqué n'est pas réduit à ce que la compétition emploie,
 * sans quoi l'appareil ne pourrait créer de match que sur les disciplines déjà programmées, ni
 * engager un licencié qui n'a encore tiré nulle part.
 *
 * Contrepartie assumée : une archive transmise à un club voisin emporte aussi la liste complète des
 * licenciés.
 */
export const documentCompetitionSchema = z.object({
  format: z.literal('tirscore.competition'),
  ...enTete,
  competition: competitionDocumentSchema,
  typesSerie: z.array(typeSerieDocumentSchema),
  disciplines: z.array(disciplineDocumentSchema),
  stands: z.array(standDocumentSchema),
  clubs: z.array(clubDocumentSchema),
  tireurs: z.array(tireurDocumentSchema),
  matchs: z.array(matchDocumentSchema),
});
export type DocumentCompetition = z.infer<typeof documentCompetitionSchema>;

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export const MODES_IMPORT = ['ajouter', 'remplacer'] as const;
export const modeImportSchema = z.enum(MODES_IMPORT);
export type ModeImport = z.infer<typeof modeImportSchema>;

/**
 * `ajouter` ne crée que ce qui manque et ne touche à rien d'existant — c'est le mode sûr.
 * `remplacer` met aussi à jour les entrées de même nom : modifier le barème d'un type de série
 * **change les scores déjà enregistrés**, puisqu'ils se recalculent depuis les coups.
 */
export const importSchema = z.object({
  document: z.unknown(),
  mode: modeImportSchema.default('ajouter'),
  /** Vrai ⇒ rien n'est écrit, seul le compte rendu est calculé. */
  apercu: z.boolean().default(false),
});
export type DemandeImport = z.infer<typeof importSchema>;

/** Ce qu'un import a fait — ou ferait, en mode aperçu. */
export interface BilanImport {
  crees: string[];
  misAJour: string[];
  ignores: string[];
}

export interface RapportImportDisciplines {
  apercu: boolean;
  mode: ModeImport;
  typesSerie: BilanImport;
  disciplines: BilanImport;
}

export interface RapportImportStands {
  apercu: boolean;
  mode: ModeImport;
  stands: BilanImport;
  /** Postes qui disparaîtraient, et engagements emportés avec eux. */
  postesSupprimes: number;
  engagementsSupprimes: number;
}

export interface RapportImportTireurs {
  apercu: boolean;
  mode: ModeImport;
  clubs: BilanImport;
  /** Les tireurs sont désignés par leur licence, suivie du nom pour la lisibilité. */
  tireurs: BilanImport;
}

export interface RapportImportCompetition {
  apercu: boolean;
  mode: ModeImport;
  competition: { nom: string; cree: boolean; misAJour: boolean };
  typesSerie: BilanImport;
  disciplines: BilanImport;
  stands: BilanImport;
  clubs: BilanImport;
  tireurs: BilanImport;
  matchs: BilanImport;
  engagements: BilanImport;
  /**
   * Postes que l'import retirerait, et engagements emportés avec eux.
   *
   * Le document porte tout le catalogue des stands : en mode `remplacer`, il peut donc réduire le
   * nombre de postes d'un stand que la compétition ne touche même pas. L'aperçu doit l'annoncer
   * avant qu'on confirme, comme le fait déjà l'import de stands seuls.
   */
  postesSupprimes: number;
  engagementsSupprimes: number;
  /** Coups réellement écrits — le reste du document n'est que du référentiel. */
  coupsEcrits: number;
  /** Ce que l'import n'a pas pu reprendre, énoncé plutôt que passé sous silence. */
  anomalies: string[];
}

export const bilanVide = (): BilanImport => ({ crees: [], misAJour: [], ignores: [] });
