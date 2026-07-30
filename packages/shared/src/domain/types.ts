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
  /** ISO `YYYY-MM-DD`. L'âge et la catégorie en sont dérivés, jamais figés. */
  dateNaissance: string;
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

/** Une discipline enchaîne des types de série, dans un ordre déterminé. */
export interface DisciplineComplete extends Discipline {
  typesSerie: Array<{ ordre: number; typeSerie: TypeSerie }>;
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
}

export interface SerieSaisie {
  ordre: number;
  typeSerie: TypeSerie;
  /** Renseigné pour la famille `hit_factor` (§5.3, §9). */
  temps: number | null;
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
  coups: CoupCalcule[];
}

export interface ResultatEngagement {
  total: number;
  series: SerieCalculee[];
  departConfig: DepartConfig;
  complete: boolean;
}
