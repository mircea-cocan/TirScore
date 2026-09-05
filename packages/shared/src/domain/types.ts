import type {
  ClassementConfig,
  DepartConfig,
  FamilleScore,
  ScoringConfig,
  Sexe,
  TypeCompetition,
} from './config.js';

/**
 * Types du domaine côté moteur : volontairement découplés des lignes Drizzle.
 * Le moteur de score reçoit ces structures et ne connaît ni la base ni HTTP (§5).
 */

// ---------------------------------------------------------------------------
// Référentiel
// ---------------------------------------------------------------------------

export interface Club {
  id: number;
  nom: string;
  affiliation: string | null;
}

export interface Tireur {
  id: number;
  licence: string;
  nom: string;
  prenom: string;
  sexe: Sexe;
  /** Millésime. L'âge et la catégorie en sont dérivés, jamais figés. */
  anneeNaissance: number;
  clubId: number;
}

export interface Stand {
  id: number;
  nom: string;
  distance: number;
}

export interface Poste {
  id: number;
  standId: number;
  numero: number;
}

/** Catalogue réutilisable qui porte tout le scoring (§4.2). */
export interface TypeSerie {
  id: number;
  nom: string;
  familleScore: FamilleScore;
  cible: string | null;
  nbCoups: number;
  /** `null` ⇒ tous les coups comptent ; sinon on retient les N meilleurs (cas TAR). */
  nbCoupsRetenus: number | null;
  scoringConfig: ScoringConfig;
}

export interface Discipline {
  id: number;
  nom: string;
}

/**
 * Phase : regroupement de séries **consécutives** au sein d'une discipline (§9).
 *
 * Elle sert au confort de lecture — « précision » puis « vitesse » au 25 m — et donne des
 * sous-totaux à la saisie comme au classement du match. Une phase ne porte aujourd'hui qu'un nom
 * et un rang ; le jour où elle devra porter un temps global pour le hit factor, il faudra la
 * matérialiser en entité à part entière.
 */
export interface Phase {
  nom: string;
  ordre: number;
}

/** Une discipline enchaîne des types de série, dans un ordre déterminé. */
export interface DisciplineComplete extends Discipline {
  typesSerie: Array<{
    ordre: number;
    typeSerie: TypeSerie;
    phase: Phase | null;
    /** Cette série se saisit avec la suivante (§6.2) — voir `groupesDeSaisie`. */
    apparieSuivante: boolean;
  }>;
}

// ---------------------------------------------------------------------------
// Compétition, match, engagement
// ---------------------------------------------------------------------------

export interface Competition {
  id: number;
  nom: string;
  type: TypeCompetition;
  annee: number;
  classementConfig: ClassementConfig;
}

export interface Match {
  id: number;
  competitionId: number;
  standId: number;
  /** ISO `YYYY-MM-DDTHH:mm`. */
  moment: string;
  libelleCreneau: string | null;
}

export interface Engagement {
  id: number;
  tireurId: number;
  matchId: number;
  disciplineId: number;
  posteId: number;
  relais: number | null;
  totalCalcule: number | null;
  departConfig: DepartConfig | null;
  /** Jeton de concurrence optimiste (§6.3). */
  version: number;
}

// ---------------------------------------------------------------------------
// Entrées du moteur : ce qui est saisi
// ---------------------------------------------------------------------------

/** Le coup est la seule donnée réellement saisie ; `null` = emplacement encore vide. */
export interface CoupSaisi {
  ordre: number;
  valeur: number | null;
  /**
   * Mouche saisie à côté de la valeur, quand la cible ne permet pas de la coder (règle `saisie`).
   * Fait partie du coup — ce n'est pas un cache, rien ne permettrait de la reconstruire.
   *
   * **Obligatoire à dessein.** Facultative, elle s'oubliait sans bruit : un chargeur qui ne lisait
   * pas la colonne produisait des coups sans drapeau, et le compteur de mouches restait à zéro sans
   * qu'aucun type ne proteste. Tout site qui reconstruit un coup doit dire ce qu'il en fait.
   */
  mouche: boolean;
}

export interface SerieSaisie {
  ordre: number;
  typeSerie: TypeSerie;
  /** Renseigné pour la famille `hit_factor` (§5.3, §9). */
  temps: number | null;
  /**
   * Phase à laquelle appartient la série — instantané pris à la génération de la structure.
   * Modifier le découpage de la discipline ne rejoue donc pas les engagements déjà créés.
   */
  phase: Phase | null;
  coups: CoupSaisi[];
}

// ---------------------------------------------------------------------------
// Sorties du moteur : ce qui est calculé
// ---------------------------------------------------------------------------

export interface CoupCalcule {
  ordre: number;
  valeur: number | null;
  points: number;
  /** Faux quand le coup est écarté par `nbCoupsRetenus`. */
  retenu: boolean;
  estMouche: boolean;
  estDix: boolean;
}

export interface SerieCalculee {
  ordre: number;
  typeSerieId: number;
  nom: string;
  famille: FamilleScore;
  /** Total de la série exprimé dans l'unité de la famille (points, ou hit factor). */
  total: number;
  /** Somme brute des points, avant division par le temps pour `hit_factor`. */
  points: number;
  temps: number | null;
  nbDix: number;
  nbMouches: number;
  /** Vrai quand tous les emplacements de coups sont renseignés. */
  complete: boolean;
  phase: Phase | null;
  coups: CoupCalcule[];
}

/** Sous-total d'une phase : somme de ses séries, dans l'unité de la famille de score. */
export interface PhaseCalculee extends Phase {
  total: number;
  /** Ordres des séries qui la composent, dans l'ordre de tir. */
  ordresSeries: number[];
  nbDix: number;
  nbMouches: number;
  nbSeries: number;
  nbSeriesCompletes: number;
  complete: boolean;
}

export interface ResultatEngagement {
  total: number;
  series: SerieCalculee[];
  /** Vide quand la discipline ne découpe pas ses séries en phases. */
  phases: PhaseCalculee[];
  departConfig: DepartConfig;
  complete: boolean;
}
