import { z } from 'zod';
import {
  anneeNaissanceSchema,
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

/**
 * ⚠️ Les schémas de modification ne se dérivent **pas** d'un `.partial()` du schéma de création
 * quand celui-ci porte des `.default()` : `.partial()` rend le champ facultatif mais laisse la
 * valeur par défaut s'appliquer. Un `PATCH {}` écraserait alors le champ absent par son défaut.
 * Les champs à défaut sont donc redéclarés en `.optional()` pur dans les schémas de modification.
 */

// ---------------------------------------------------------------------------
// Référentiel
// ---------------------------------------------------------------------------

export const clubCreationSchema = z.object({
  nom: z.string().min(1).max(120),
  affiliation: z.string().max(40).nullable().default(null),
});
export type ClubCreation = z.infer<typeof clubCreationSchema>;

export const clubModificationSchema = z.object({
  nom: z.string().min(1).max(120).optional(),
  affiliation: z.string().max(40).nullable().optional(),
});
export type ClubModification = z.infer<typeof clubModificationSchema>;

export const tireurCreationSchema = z.object({
  licence: z.string().min(1).max(30),
  nom: z.string().min(1).max(80),
  prenom: z.string().min(1).max(80),
  sexe: sexeSchema,
  anneeNaissance: anneeNaissanceSchema,
  clubId: z.number().int().positive(),
});
export type TireurCreation = z.infer<typeof tireurCreationSchema>;

export const tireurModificationSchema = tireurCreationSchema.partial();
export type TireurModification = z.infer<typeof tireurModificationSchema>;

export const standCreationSchema = z.object({
  nom: z.string().min(1).max(80),
  distance: z.number().int().positive(),
  /** Crée d'office les postes numérotés de 1 à N. */
  nbPostes: z.number().int().positive().max(200).optional(),
});
export type StandCreation = z.infer<typeof standCreationSchema>;

/** Le nombre de postes se pilote par `PUT /stands/:id/postes`, pas par cette route. */
export const standModificationSchema = standCreationSchema.omit({ nbPostes: true }).partial();
export type StandModification = z.infer<typeof standModificationSchema>;

/**
 * Redimensionnement des postes d'un stand.
 * Réduire le nombre de postes supprime les postes en trop **et les engagements qui les occupaient**.
 */
export const postesStandSchema = z.object({
  nbPostes: z.number().int().min(0).max(200),
});
export type PostesStand = z.infer<typeof postesStandSchema>;

export const typeSerieCreationSchema = z.object({
  nom: z.string().min(1).max(120),
  familleScore: familleScoreSchema,
  cible: z.string().max(80).nullable().default(null),
  nbCoups: z.number().int().positive().max(500),
  nbCoupsRetenus: z.number().int().positive().max(500).nullable().default(null),
  scoringConfig: scoringConfigSchema,
});
export type TypeSerieCreation = z.infer<typeof typeSerieCreationSchema>;

export const typeSerieModificationSchema = z.object({
  nom: z.string().min(1).max(120).optional(),
  familleScore: familleScoreSchema.optional(),
  cible: z.string().max(80).nullable().optional(),
  nbCoups: z.number().int().positive().max(500).optional(),
  nbCoupsRetenus: z.number().int().positive().max(500).nullable().optional(),
  scoringConfig: scoringConfigSchema.optional(),
});
export type TypeSerieModification = z.infer<typeof typeSerieModificationSchema>;

/**
 * Découpage en phases (§9), exprimé en **tranches consécutives** de l'enchaînement :
 * `[{ nom: 'Précision', nbSeries: 3 }, { nom: 'Vitesse', nbSeries: 3 }]`.
 *
 * Cette forme garantit par construction que les phases sont contiguës et ne se chevauchent pas —
 * ce qu'une phase déclarée série par série ne garantirait pas.
 */
export const phaseSchema = z.object({
  nom: z.string().min(1).max(60),
  nbSeries: z.number().int().positive().max(100),
});
export type PhaseCreation = z.infer<typeof phaseSchema>;

const disciplineChamps = {
  nom: z.string().min(1).max(120),
  /** Enchaînement ordonné des types de série ; l'ordre est celui du tableau. */
  typesSerieIds: z.array(z.number().int().positive()).min(1),
  /** Absent ou vide ⇒ discipline non découpée. Sinon, doit couvrir exactement l'enchaînement. */
  phases: z.array(phaseSchema).optional(),
  /**
   * Rangs des séries qui se saisissent avec la suivante (§6.2) : `[1, 3]` apparie 1 avec 2 et 3
   * avec 4. Absent ou vide ⇒ une série par saisie. Un rang sans suivante reste saisi seul, ce que
   * `groupesDeSaisie` tranche — le contrat ne l'interdit pas pour que retirer la dernière série
   * d'un enchaînement ne rende pas la discipline invalide.
   */
  appariements: z.array(z.number().int().positive()).optional(),
};

/** Les phases, si elles existent, couvrent l'enchaînement en entier — ni trou ni débordement. */
function phasesCouvrentLEnchainement(valeur: {
  typesSerieIds: number[];
  phases?: PhaseCreation[];
}): boolean {
  if (!valeur.phases || valeur.phases.length === 0) return true;
  const couvert = valeur.phases.reduce((somme, phase) => somme + phase.nbSeries, 0);
  return couvert === valeur.typesSerieIds.length;
}

const messagePhases = {
  message: 'Les phases doivent couvrir exactement les séries de la discipline',
  path: ['phases'],
};

/** Les appariements désignent des rangs existants, chacun au plus une fois. */
function appariementsDansLEnchainement(valeur: {
  typesSerieIds: number[];
  appariements?: number[];
}): boolean {
  if (!valeur.appariements || valeur.appariements.length === 0) return true;
  const distincts = new Set(valeur.appariements);
  if (distincts.size !== valeur.appariements.length) return false;
  return valeur.appariements.every((ordre) => ordre <= valeur.typesSerieIds.length);
}

const messageAppariements = {
  message: 'Les appariements doivent désigner des séries de la discipline, sans doublon',
  path: ['appariements'],
};

export const disciplineCreationSchema = z
  .object(disciplineChamps)
  .refine(phasesCouvrentLEnchainement, messagePhases)
  .refine(appariementsDansLEnchainement, messageAppariements);
export type DisciplineCreation = z.infer<typeof disciplineCreationSchema>;

/**
 * Fournir `typesSerieIds` remplace intégralement l'enchaînement, phases comprises.
 * Les engagements déjà créés gardent la structure générée à leur création : rejouer la structure
 * d'un engagement en cours de match n'aurait pas de sens.
 */
export const disciplineModificationSchema = z
  .object({
    nom: disciplineChamps.nom.optional(),
    typesSerieIds: disciplineChamps.typesSerieIds.optional(),
    phases: disciplineChamps.phases,
    appariements: disciplineChamps.appariements,
  })
  .refine(
    (valeur) =>
      valeur.typesSerieIds === undefined ||
      phasesCouvrentLEnchainement({ typesSerieIds: valeur.typesSerieIds, phases: valeur.phases }),
    messagePhases,
  )
  .refine(
    (valeur) =>
      valeur.typesSerieIds === undefined ||
      appariementsDansLEnchainement({
        typesSerieIds: valeur.typesSerieIds,
        appariements: valeur.appariements,
      }),
    messageAppariements,
  );
export type DisciplineModification = z.infer<typeof disciplineModificationSchema>;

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

export const competitionModificationSchema = competitionCreationSchema.partial();
export type CompetitionModification = z.infer<typeof competitionModificationSchema>;

/**
 * Résultat d'une initialisation : ce que le vidage des matchs a emporté.
 * La compétition, elle, subsiste avec son nom, son année et sa règle de classement.
 */
export interface BilanInitialisation {
  matchsSupprimes: number;
  engagementsSupprimes: number;
  coupsSupprimes: number;
}

export const matchCreationSchema = z.object({
  competitionId: z.number().int().positive(),
  standId: z.number().int().positive(),
  moment: z.string().min(10).max(25),
  libelleCreneau: z.string().max(60).nullable().default(null),
  /** Disciplines proposées par le match (1..N). */
  disciplinesIds: z.array(z.number().int().positive()).min(1),
});
export type MatchCreation = z.infer<typeof matchCreationSchema>;

/** Fournir `disciplinesIds` remplace la liste des disciplines proposées par le match. */
export const matchModificationSchema = z.object({
  competitionId: z.number().int().positive().optional(),
  standId: z.number().int().positive().optional(),
  moment: z.string().min(10).max(25).optional(),
  libelleCreneau: z.string().max(60).nullable().optional(),
  disciplinesIds: z.array(z.number().int().positive()).min(1).optional(),
});
export type MatchModification = z.infer<typeof matchModificationSchema>;

export const engagementCreationSchema = z.object({
  tireurId: z.number().int().positive(),
  disciplineId: z.number().int().positive(),
  posteId: z.number().int().positive(),
  relais: z.number().int().positive().nullable().default(null),
});
export type EngagementCreation = z.infer<typeof engagementCreationSchema>;

/**
 * Changer la discipline d'un engagement régénère sa structure de séries : les coups déjà saisis
 * sont perdus. Le serveur le refuse dès qu'un coup existe, sauf `forcer: true`.
 */
export const engagementModificationSchema = z.object({
  tireurId: z.number().int().positive().optional(),
  disciplineId: z.number().int().positive().optional(),
  posteId: z.number().int().positive().optional(),
  relais: z.number().int().positive().nullable().optional(),
  /** Assume la perte des coups lors d'un changement de discipline. */
  forcer: z.boolean().default(false),
});
export type EngagementModification = z.infer<typeof engagementModificationSchema>;

// ---------------------------------------------------------------------------
// Saisie d'une série — le geste central du smartphone (§6.1, §6.2)
// ---------------------------------------------------------------------------

export const soumissionSerieSchema = z
  .object({
    /** Valeurs brutes dans l'ordre de tir ; `null` = emplacement laissé vide. */
    valeurs: z.array(z.number().nullable()).min(1).max(500),
    /**
     * Mouches, alignées sur `valeurs`. Optionnel à dessein : une soumission restée en file d'attente
     * hors ligne avant l'arrivée de la mouche reste valide, et vaut alors « aucune mouche ».
     */
    mouches: z.array(z.boolean()).max(500).optional(),
    /** Requis pour la famille `hit_factor`, interdit ailleurs. */
    temps: z.number().positive().nullable().default(null),
    /**
     * Jeton de concurrence optimiste (§6.3). Absent ⇒ pas de contrôle de version :
     * utile pour un premier envoi, à fournir pour toute correction.
     */
    version: z.number().int().nonnegative().optional(),
  })
  .refine((s) => s.mouches === undefined || s.mouches.length === s.valeurs.length, {
    message: 'Les mouches doivent être alignées sur les valeurs, une par coup',
    path: ['mouches'],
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
