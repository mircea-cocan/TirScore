import { z } from 'zod';
import { familleScoreSchema, scoringConfigSchema } from '../domain/config.js';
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

export const bilanVide = (): BilanImport => ({ crees: [], misAJour: [], ignores: [] });
