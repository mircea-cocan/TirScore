import type {
  ClassementConfig,
  DepartConfig,
  FamilleScore,
  ScoringConfig,
  Sexe,
  TypeCompetition,
} from '@tirscore/shared';
import { scoringConfigSchema } from '@tirscore/shared';
import { relations, sql } from 'drizzle-orm';
import {
  customType,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * Schéma relationnel — traduction des entités de la conception (§4 du document technique).
 *
 * Les colonnes `*_config` sont du JSON (texte SQLite) : elles portent le paramétrage variable
 * (barèmes, règles de classement, valeurs de départage) et sont validées par Zod à l'entrée.
 *
 * **Suppression en cascade partout.** Choix assumé : supprimer une entité emporte tout ce qui en
 * dépend, coups compris. Supprimer un club efface ses tireurs, donc leurs engagements et leurs
 * résultats ; supprimer un type de série retire les séries correspondantes des engagements déjà
 * tirés. L'interface d'administration doit donc annoncer l'étendue de chaque suppression avant de
 * la confirmer — la base ne retient plus rien.
 */

const id = () => integer('id').primaryKey({ autoIncrement: true });

/**
 * `scoring_config`, relu par son schéma Zod **à chaque lecture**.
 *
 * Le schéma sait traduire les configurations écrites par une version antérieure (voir le shim de
 * `scoringConfigSchema`). Le faire tourner à l'écriture seulement ne suffit pas : les lignes déjà
 * en base, elles, ne repassent jamais par une écriture. Poser la traduction ici plutôt que dans
 * chaque service la rend impossible à oublier — le JSON qui sort de la base a toujours la forme
 * courante, pour le moteur comme pour les écrans.
 */
const scoringConfigJson = customType<{ data: ScoringConfig; driverData: string }>({
  dataType: () => 'text',
  toDriver: (config) => JSON.stringify(config),
  fromDriver: (brut) => scoringConfigSchema.parse(JSON.parse(brut)),
});

// ---------------------------------------------------------------------------
// Référentiel
// ---------------------------------------------------------------------------

export const club = sqliteTable('club', {
  id: id(),
  nom: text('nom').notNull(),
  /** N° d'affiliation FFTir. */
  affiliation: text('affiliation'),
});

export const tireur = sqliteTable(
  'tireur',
  {
    id: id(),
    /** Identifiant métier du tireur. */
    licence: text('licence').notNull(),
    nom: text('nom').notNull(),
    prenom: text('prenom').notNull(),
    sexe: text('sexe').$type<Sexe>().notNull(),
    /** Millésime — l'âge sportif et la catégorie en sont dérivés, jamais figés (§4.2). */
    anneeNaissance: integer('annee_naissance').notNull(),
    clubId: integer('club_id')
      .notNull()
      .references(() => club.id, { onDelete: 'cascade' }),
  },
  (t) => [unique('tireur_licence_unique').on(t.licence), index('tireur_club_idx').on(t.clubId)],
);

export const stand = sqliteTable('stand', {
  id: id(),
  nom: text('nom').notNull(),
  /** Distance de tir en mètres. */
  distance: integer('distance').notNull(),
});

export const poste = sqliteTable(
  'poste',
  {
    id: id(),
    standId: integer('stand_id')
      .notNull()
      .references(() => stand.id, { onDelete: 'cascade' }),
    numero: integer('numero').notNull(),
  },
  (t) => [unique('poste_stand_numero_unique').on(t.standId, t.numero)],
);

/** Catalogue réutilisable : le type de série porte tout le scoring (§4.2). */
export const typeSerie = sqliteTable('type_serie', {
  id: id(),
  nom: text('nom').notNull(),
  familleScore: text('famille_score').$type<FamilleScore>().notNull(),
  cible: text('cible'),
  nbCoups: integer('nb_coups').notNull(),
  /** NULL = tous les coups comptent ; sinon on retient les N meilleurs (cas TAR). */
  nbCoupsRetenus: integer('nb_coups_retenus'),
  scoringConfig: scoringConfigJson('scoring_config').notNull(),
});

export const discipline = sqliteTable('discipline', {
  id: id(),
  nom: text('nom').notNull(),
});

/** Enchaînement ordonné des types de série d'une discipline. */
export const disciplineTypeSerie = sqliteTable(
  'discipline_type_serie',
  {
    disciplineId: integer('discipline_id')
      .notNull()
      .references(() => discipline.id, { onDelete: 'cascade' }),
    typeSerieId: integer('type_serie_id')
      .notNull()
      .references(() => typeSerie.id, { onDelete: 'cascade' }),
    ordre: integer('ordre').notNull(),
    /**
     * Phase à laquelle appartient cette série (§9) — regroupement de séries consécutives, du type
     * « précision » puis « vitesse ». NULL = discipline non découpée.
     *
     * Volontairement dénormalisé : une phase ne porte qu'un nom et un rang, et s'écrit toujours
     * d'un bloc avec l'enchaînement de sa discipline. Le jour où elle devra porter un temps global
     * pour le hit factor, il faudra la matérialiser en table.
     */
    phaseNom: text('phase_nom'),
    phaseOrdre: integer('phase_ordre'),
    /**
     * Cette série se saisit avec la suivante : le tireur tire les deux, puis annonce les scores
     * d'un coup. Purement ergonomique — l'appariement n'entre dans aucun calcul, contrairement à
     * la phase, et n'est donc volontairement **pas** recopié en instantané sur `serie` : l'écran de
     * saisie le relit dans la discipline.
     */
    apparieSuivante: integer('apparie_suivante', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.disciplineId, t.ordre] })],
);

// ---------------------------------------------------------------------------
// Compétitions et matchs
// ---------------------------------------------------------------------------

export const competition = sqliteTable(
  'competition',
  {
    id: id(),
    nom: text('nom').notNull(),
    type: text('type').$type<TypeCompetition>().notNull(),
    annee: integer('annee').notNull(),
    /** Axes de catégorie, agrégation « N meilleurs matchs + opération », seuil. */
    classementConfig: text('classement_config', { mode: 'json' })
      .$type<ClassementConfig>()
      .notNull(),
    /**
     * Compétition active de l'instance : elle donne son contexte au tableau de bord et à la saisie.
     * Une seule à la fois, pour tout le club.
     */
    active: integer('active', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    // Index unique partiel : SQLite interdit lui-même une seconde compétition active. La règle ne
    // dépend donc pas du code applicatif.
    uniqueIndex('competition_active_unique')
      .on(t.active)
      .where(sql`${t.active} = 1`),
  ],
);

/** Un match = un stand à un moment donné, rattaché à une compétition. */
export const match = sqliteTable(
  'match',
  {
    id: id(),
    competitionId: integer('competition_id')
      .notNull()
      .references(() => competition.id, { onDelete: 'cascade' }),
    standId: integer('stand_id')
      .notNull()
      .references(() => stand.id, { onDelete: 'cascade' }),
    /** `YYYY-MM-DDTHH:mm`. */
    moment: text('moment').notNull(),
    libelleCreneau: text('libelle_creneau'),
    /**
     * Force ce match comme match actif de son stand, quelle que soit l'heure.
     * Sans épingle, le match actif se déduit de `moment` — voir `choisirMatchActif` (shared).
     */
    epingle: integer('epingle', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    index('match_competition_idx').on(t.competitionId),
    index('match_stand_idx').on(t.standId),
    // Un seul match épinglé par stand, garanti par la base.
    uniqueIndex('match_epingle_stand_unique')
      .on(t.standId)
      .where(sql`${t.epingle} = 1`),
  ],
);

/** Un match propose 1..N disciplines (ex. 830 et 832 côte à côte). */
export const matchDiscipline = sqliteTable(
  'match_discipline',
  {
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id, { onDelete: 'cascade' }),
    disciplineId: integer('discipline_id')
      .notNull()
      .references(() => discipline.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.disciplineId] })],
);

// ---------------------------------------------------------------------------
// Engagement — pivot du modèle
// ---------------------------------------------------------------------------

export const engagement = sqliteTable(
  'engagement',
  {
    id: id(),
    tireurId: integer('tireur_id')
      .notNull()
      .references(() => tireur.id, { onDelete: 'cascade' }),
    matchId: integer('match_id')
      .notNull()
      .references(() => match.id, { onDelete: 'cascade' }),
    /** Doit appartenir aux disciplines proposées par le match (vérifié applicativement). */
    disciplineId: integer('discipline_id')
      .notNull()
      .references(() => discipline.id, { onDelete: 'cascade' }),
    /** Doit appartenir au stand du match (vérifié applicativement). */
    posteId: integer('poste_id')
      .notNull()
      .references(() => poste.id, { onDelete: 'cascade' }),
    relais: integer('relais'),
    /** Dérivé, mis en cache pour l'affichage et le tri — reconstructible depuis les coups (§5.4). */
    totalCalcule: real('total_calcule'),
    departConfig: text('depart_config', { mode: 'json' }).$type<DepartConfig>(),
    /** Jeton de concurrence optimiste (§6.3), incrémenté à chaque recalcul. */
    version: integer('version').notNull().default(0),
  },
  (t) => [
    // Un seul engagement par tireur et par match.
    unique('engagement_tireur_match_unique').on(t.tireurId, t.matchId),
    unique('engagement_match_poste_unique').on(t.matchId, t.posteId),
    index('engagement_match_idx').on(t.matchId),
    index('engagement_discipline_idx').on(t.disciplineId),
  ],
);

export const serie = sqliteTable(
  'serie',
  {
    id: id(),
    engagementId: integer('engagement_id')
      .notNull()
      .references(() => engagement.id, { onDelete: 'cascade' }),
    typeSerieId: integer('type_serie_id')
      .notNull()
      .references(() => typeSerie.id, { onDelete: 'cascade' }),
    ordre: integer('ordre').notNull(),
    /** Renseigné pour la famille `hit_factor` (§5.3, §9). */
    temps: real('temps'),
    /**
     * Instantané de la phase, pris à la génération de la structure. Redécouper la discipline ne
     * rejoue pas les engagements déjà créés : le match a été tiré avec ces phases-là.
     */
    phaseNom: text('phase_nom'),
    phaseOrdre: integer('phase_ordre'),
  },
  (t) => [unique('serie_engagement_ordre_unique').on(t.engagementId, t.ordre)],
);

/** Seule donnée réellement saisie. */
export const coup = sqliteTable(
  'coup',
  {
    id: id(),
    serieId: integer('serie_id')
      .notNull()
      .references(() => serie.id, { onDelete: 'cascade' }),
    ordre: integer('ordre').notNull(),
    /** Valeur brute saisie : anneau, décimale, touché/manqué… NULL = emplacement vide. */
    valeur: real('valeur'),
    /**
     * Mouche saisie avec la valeur, quand la cible ne permet pas de la coder (§5.2).
     * Sur une cible à anneaux entiers, un 10 mouche et un 10 ordinaire s'écrivent tous deux « 10 » :
     * aucun seuil ne retrouve l'information, elle est donc saisie et stockée avec le coup.
     */
    mouche: integer('mouche', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [unique('coup_serie_ordre_unique').on(t.serieId, t.ordre)],
);

// ---------------------------------------------------------------------------
// Relations (API `db.query`)
// ---------------------------------------------------------------------------

export const clubRelations = relations(club, ({ many }) => ({
  tireurs: many(tireur),
}));

export const tireurRelations = relations(tireur, ({ one, many }) => ({
  club: one(club, { fields: [tireur.clubId], references: [club.id] }),
  engagements: many(engagement),
}));

export const standRelations = relations(stand, ({ many }) => ({
  postes: many(poste),
  matchs: many(match),
}));

export const posteRelations = relations(poste, ({ one }) => ({
  stand: one(stand, { fields: [poste.standId], references: [stand.id] }),
}));

export const disciplineRelations = relations(discipline, ({ many }) => ({
  typesSerie: many(disciplineTypeSerie),
  matchs: many(matchDiscipline),
}));

export const typeSerieRelations = relations(typeSerie, ({ many }) => ({
  disciplines: many(disciplineTypeSerie),
  series: many(serie),
}));

export const disciplineTypeSerieRelations = relations(disciplineTypeSerie, ({ one }) => ({
  discipline: one(discipline, {
    fields: [disciplineTypeSerie.disciplineId],
    references: [discipline.id],
  }),
  typeSerie: one(typeSerie, {
    fields: [disciplineTypeSerie.typeSerieId],
    references: [typeSerie.id],
  }),
}));

export const competitionRelations = relations(competition, ({ many }) => ({
  matchs: many(match),
}));

export const matchRelations = relations(match, ({ one, many }) => ({
  competition: one(competition, {
    fields: [match.competitionId],
    references: [competition.id],
  }),
  stand: one(stand, { fields: [match.standId], references: [stand.id] }),
  disciplines: many(matchDiscipline),
  engagements: many(engagement),
}));

export const matchDisciplineRelations = relations(matchDiscipline, ({ one }) => ({
  match: one(match, { fields: [matchDiscipline.matchId], references: [match.id] }),
  discipline: one(discipline, {
    fields: [matchDiscipline.disciplineId],
    references: [discipline.id],
  }),
}));

export const engagementRelations = relations(engagement, ({ one, many }) => ({
  tireur: one(tireur, { fields: [engagement.tireurId], references: [tireur.id] }),
  match: one(match, { fields: [engagement.matchId], references: [match.id] }),
  discipline: one(discipline, {
    fields: [engagement.disciplineId],
    references: [discipline.id],
  }),
  poste: one(poste, { fields: [engagement.posteId], references: [poste.id] }),
  series: many(serie),
}));

export const serieRelations = relations(serie, ({ one, many }) => ({
  engagement: one(engagement, { fields: [serie.engagementId], references: [engagement.id] }),
  typeSerie: one(typeSerie, { fields: [serie.typeSerieId], references: [typeSerie.id] }),
  coups: many(coup),
}));

export const coupRelations = relations(coup, ({ one }) => ({
  serie: one(serie, { fields: [coup.serieId], references: [serie.id] }),
}));

export const schema = {
  club,
  tireur,
  stand,
  poste,
  typeSerie,
  discipline,
  disciplineTypeSerie,
  competition,
  match,
  matchDiscipline,
  engagement,
  serie,
  coup,
  clubRelations,
  tireurRelations,
  standRelations,
  posteRelations,
  typeSerieRelations,
  disciplineRelations,
  disciplineTypeSerieRelations,
  competitionRelations,
  matchRelations,
  matchDisciplineRelations,
  engagementRelations,
  serieRelations,
  coupRelations,
};
