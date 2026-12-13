import type {
  Classement,
  ClassementConfig,
  ClubCreation,
  ClubModification,
  CompetitionCreation,
  CompetitionModification,
  DepartConfig,
  DisciplineComplete,
  DisciplineCreation,
  DisciplineModification,
  BilanInitialisation,
  DocumentCompetition,
  DocumentDisciplines,
  DocumentStands,
  DocumentTireurs,
  ModeImport,
  RapportImportCompetition,
  RapportImportDisciplines,
  RapportImportStands,
  RapportImportTireurs,
  EngagementCreation,
  EngagementModification,
  MatchCreation,
  MatchModification,
  PhaseCalculee,
  SerieCalculee,
  Sexe,
  SoumissionSerie,
  StandCreation,
  StandModification,
  TireurCreation,
  TireurModification,
  TypeCompetition,
  TypeSerie,
  TypeSerieCreation,
  TypeSerieModification,
} from '@tirscore/shared';

/**
 * Client d'API.
 *
 * Aucune adresse en dur (§8) : les appels sont relatifs, donc valides derrière `tirscore.local`
 * comme derrière le proxy de développement de Vite.
 */

const BASE = '/api';

export class ErreurApi extends Error {
  constructor(
    readonly statut: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ErreurApi';
  }
}

/**
 * Transport : ce qui porte l'appel jusqu'au moteur.
 *
 * En mode club, c'est `fetch` vers le Pi. En mode autonome, c'est le routeur local, qui résout la
 * même table de routes sur la base SQLite embarquée et rend une `Response` de même forme. Toute la
 * surface d'API ci-dessous, et les écrans qui l'utilisent, ignorent lequel des deux répond.
 */
export type Transport = (chemin: string, options?: RequestInit) => Promise<Response>;

const transportReseau: Transport = (chemin, options) => fetch(`${BASE}${chemin}`, options);

let transport: Transport = transportReseau;

/** Bascule le client vers le moteur embarqué. */
export function definirTransport(nouveau: Transport): void {
  transport = nouveau;
}

/** Revient au serveur du club. */
export function retablirTransportReseau(): void {
  transport = transportReseau;
}

async function appeler<T>(chemin: string, options?: RequestInit): Promise<T> {
  // `Content-Type: application/json` ne s'annonce que s'il y a réellement un corps. Sur un DELETE
  // ou un POST sans corps, Fastify refuserait la requête : « Body cannot be empty when
  // content-type is set to application/json ».
  const aUnCorps = options?.body !== undefined && options.body !== null;

  const reponse = await transport(chemin, {
    ...options,
    headers: {
      ...(aUnCorps ? { 'Content-Type': 'application/json' } : {}),
      ...options?.headers,
    },
  });

  if (!reponse.ok) {
    const corps = (await reponse.json().catch(() => null)) as {
      erreur?: string;
      message?: string;
      details?: unknown;
    } | null;
    throw new ErreurApi(
      reponse.status,
      corps?.erreur ?? 'erreur_inconnue',
      corps?.message ?? `Échec de l'appel ${chemin} (HTTP ${reponse.status})`,
      corps?.details,
    );
  }

  // 204 sur les suppressions : pas de corps à décoder.
  if (reponse.status === 204) return undefined as T;
  return (await reponse.json()) as T;
}

const envoyer = <T>(methode: string, chemin: string, corps?: unknown) =>
  appeler<T>(chemin, {
    method: methode,
    ...(corps === undefined ? {} : { body: JSON.stringify(corps) }),
  });

// ---------------------------------------------------------------------------
// Formes des réponses
// ---------------------------------------------------------------------------

export interface Sante {
  statut: 'ok' | 'degrade';
  horodatage: string;
}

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
  anneeNaissance: number;
  clubId: number;
  clubNom?: string;
}

export interface Poste {
  id: number;
  standId: number;
  numero: number;
}

export interface Stand {
  id: number;
  nom: string;
  distance: number;
  postes: Poste[];
}

export interface Competition {
  id: number;
  nom: string;
  type: TypeCompetition;
  annee: number;
  classementConfig: ClassementConfig;
  /** Compétition active de l'instance : une seule à la fois, pour tout le club. */
  active: boolean;
}

/** Match actif d'un stand et son classement live (partie « Matchs »). */
export interface ResumeStand {
  stand: { id: number; nom: string; distance: number };
  match: (MatchListe & { disciplines: string[] }) | null;
  source: 'epingle' | 'deduit' | null;
  prochain: MatchListe | null;
  nbPostes: number;
  nbEngagements: number;
}

export interface LigneTableauDeBord {
  engagementId: number;
  rang: number | null;
  posteId: number;
  posteNumero: number;
  tireur: { id: number; nom: string; prenom: string; licence: string };
  clubNom: string;
  disciplineNom: string;
  series: Array<{ ordre: number; nom: string; total: number; complete: boolean; entame: boolean }>;
  /** Sous-totaux par phase (§9) ; vide si la discipline ne découpe pas ses séries. */
  phases: PhaseCalculee[];
  total: number;
  nbDix: number;
  nbMouches: number;
  nbSeries: number;
  nbSeriesCompletes: number;
  complete: boolean;
}

export interface DetailStand extends ResumeStand {
  competition: Competition;
  lignes: LigneTableauDeBord[];
}

/** Tableau d'un match choisi dans la liste, qu'il soit actif ou non. */
export interface TableauMatch {
  match: MatchListe & { disciplines: string[] };
  lignes: LigneTableauDeBord[];
}

export interface MatchListe {
  id: number;
  competitionId: number;
  standId: number;
  moment: string;
  libelleCreneau: string | null;
  epingle: boolean;
  competitionNom: string;
  standNom: string;
}

export interface MatchDetail {
  id: number;
  competitionId: number;
  standId: number;
  moment: string;
  libelleCreneau: string | null;
  epingle: boolean;
  competition: Competition;
  stand: { id: number; nom: string; distance: number };
  disciplines: Array<{ id: number; nom: string }>;
  postes: Poste[];
}

export interface EngagementListe {
  id: number;
  tireurId: number;
  disciplineId: number;
  posteId: number;
  relais: number | null;
  totalCalcule: number | null;
  version: number;
  tireur: { id: number; licence: string; nom: string; prenom: string };
  disciplineNom: string;
  posteNumero: number;
}

export interface EngagementDetail {
  id: number;
  tireurId: number;
  matchId: number;
  disciplineId: number;
  posteId: number;
  relais: number | null;
  version: number;
  total: number;
  complete: boolean;
  departConfig: DepartConfig;
  series: SerieCalculee[];
  phases: PhaseCalculee[];
  /** Séries à saisir ensemble (§6.2) : `[[1, 2], [3]]`. Une entrée par groupe, dans l'ordre de tir. */
  groupesSaisie: number[][];
  /** Types de série de la discipline : portent le `scoringConfig` dont dérive le clavier. */
  typesSerie: TypeSerie[];
}

export interface ReponseSoumission {
  engagementId: number;
  version: number;
  total: number;
  complete: boolean;
  /** Sous-totaux par phase recalculés : évite de relire tout l'engagement après chaque saisie. */
  phases: PhaseCalculee[];
  serie: SerieCalculee | null;
}

export interface ReponseClassement {
  competition: { id: number; nom: string; annee: number };
  disciplineId: number;
  config: ClassementConfig;
  classements: Classement[];
}

/** Ce qu'une suppression emporte, la cascade étant totale. */
export interface ImpactSuppression {
  tireurs: number;
  disciplines: number;
  matchs: number;
  engagements: number;
  coups: number;
}

// ---------------------------------------------------------------------------
// Points d'accès
// ---------------------------------------------------------------------------

export const api = {
  sante: () => appeler<Sante>('/sante'),

  clubs: {
    lister: () => appeler<Club[]>('/clubs'),
    lire: (id: number) => appeler<Club>(`/clubs/${id}`),
    creer: (payload: ClubCreation) => envoyer<Club>('POST', '/clubs', payload),
    modifier: (id: number, payload: ClubModification) =>
      envoyer<Club>('PATCH', `/clubs/${id}`, payload),
    impact: (id: number) => appeler<ImpactSuppression>(`/clubs/${id}/impact-suppression`),
    supprimer: (id: number) => envoyer<void>('DELETE', `/clubs/${id}`),
  },

  tireurs: {
    lister: () => appeler<Tireur[]>('/tireurs'),
    lire: (id: number) => appeler<Tireur>(`/tireurs/${id}`),
    creer: (payload: TireurCreation) => envoyer<Tireur>('POST', '/tireurs', payload),
    modifier: (id: number, payload: TireurModification) =>
      envoyer<Tireur>('PATCH', `/tireurs/${id}`, payload),
    impact: (id: number) => appeler<ImpactSuppression>(`/tireurs/${id}/impact-suppression`),
    supprimer: (id: number) => envoyer<void>('DELETE', `/tireurs/${id}`),
  },

  stands: {
    lister: () => appeler<Stand[]>('/stands'),
    lire: (id: number) => appeler<Stand>(`/stands/${id}`),
    creer: (payload: StandCreation) => envoyer<Stand>('POST', '/stands', payload),
    modifier: (id: number, payload: StandModification) =>
      envoyer<Stand>('PATCH', `/stands/${id}`, payload),
    redimensionner: (id: number, nbPostes: number) =>
      envoyer<{ id: number; postes: Poste[] }>('PUT', `/stands/${id}/postes`, { nbPostes }),
    impact: (id: number) => appeler<ImpactSuppression>(`/stands/${id}/impact-suppression`),
    supprimer: (id: number) => envoyer<void>('DELETE', `/stands/${id}`),
  },

  typesSerie: {
    lister: () => appeler<TypeSerie[]>('/types-serie'),
    lire: (id: number) => appeler<TypeSerie>(`/types-serie/${id}`),
    creer: (payload: TypeSerieCreation) => envoyer<TypeSerie>('POST', '/types-serie', payload),
    modifier: (id: number, payload: TypeSerieModification) =>
      envoyer<TypeSerie>('PATCH', `/types-serie/${id}`, payload),
    impact: (id: number) => appeler<ImpactSuppression>(`/types-serie/${id}/impact-suppression`),
    supprimer: (id: number) => envoyer<void>('DELETE', `/types-serie/${id}`),
  },

  disciplines: {
    lister: () => appeler<DisciplineComplete[]>('/disciplines'),
    lire: (id: number) => appeler<DisciplineComplete>(`/disciplines/${id}`),
    creer: (payload: DisciplineCreation) =>
      envoyer<DisciplineComplete>('POST', '/disciplines', payload),
    modifier: (id: number, payload: DisciplineModification) =>
      envoyer<DisciplineComplete>('PATCH', `/disciplines/${id}`, payload),
    impact: (id: number) => appeler<ImpactSuppression>(`/disciplines/${id}/impact-suppression`),
    supprimer: (id: number) => envoyer<void>('DELETE', `/disciplines/${id}`),
  },

  /** Échange de configuration par fichier JSON. */
  echange: {
    exporterDisciplines: () => appeler<DocumentDisciplines>('/configuration/disciplines/export'),
    importerDisciplines: (document: unknown, mode: ModeImport, apercu: boolean) =>
      envoyer<RapportImportDisciplines>('POST', '/configuration/disciplines/import', {
        document,
        mode,
        apercu,
      }),

    exporterStands: () => appeler<DocumentStands>('/configuration/stands/export'),
    importerStands: (document: unknown, mode: ModeImport, apercu: boolean) =>
      envoyer<RapportImportStands>('POST', '/configuration/stands/import', {
        document,
        mode,
        apercu,
      }),

    /** Un même document porte les clubs et les tireurs. */
    exporterTireurs: () => appeler<DocumentTireurs>('/configuration/tireurs/export'),
    importerTireurs: (document: unknown, mode: ModeImport, apercu: boolean) =>
      envoyer<RapportImportTireurs>('POST', '/configuration/tireurs/import', {
        document,
        mode,
        apercu,
      }),

    /** Archive complète : la compétition, ce qu'elle référence, et ses résultats. */
    exporterCompetition: (competitionId: number) =>
      appeler<DocumentCompetition>(`/competitions/${competitionId}/export`),
    importerCompetition: (document: unknown, mode: ModeImport, apercu: boolean) =>
      envoyer<RapportImportCompetition>('POST', '/competitions/import', {
        document,
        mode,
        apercu,
      }),
  },

  /** Contexte actif de l'instance et tableau de bord. */
  contexte: {
    competitionActive: () =>
      appeler<{ competition: Competition | null }>('/competitions/active').then(
        (r) => r.competition,
      ),
    activer: (competitionId: number) =>
      envoyer<Competition>('POST', `/competitions/${competitionId}/activer`),
    stands: () => appeler<{ competition: Competition; stands: ResumeStand[] }>('/tableau-de-bord'),
    stand: (standId: number) => appeler<DetailStand>(`/stands/${standId}/tableau-de-bord`),
    epingler: (matchId: number, epingle: boolean) =>
      envoyer<MatchListe>('PUT', `/matchs/${matchId}/epingle`, { epingle }),
  },

  competitions: {
    lister: () => appeler<Competition[]>('/competitions'),
    lire: (id: number) => appeler<Competition>(`/competitions/${id}`),
    creer: (payload: CompetitionCreation) => envoyer<Competition>('POST', '/competitions', payload),
    /** Initialise : supprime tous les matchs, la compétition elle-même subsistant. */
    viderMatchs: (id: number) =>
      envoyer<BilanInitialisation>('DELETE', `/competitions/${id}/matchs`),
    modifier: (id: number, payload: CompetitionModification) =>
      envoyer<Competition>('PATCH', `/competitions/${id}`, payload),
    impact: (id: number) => appeler<ImpactSuppression>(`/competitions/${id}/impact-suppression`),
    supprimer: (id: number) => envoyer<void>('DELETE', `/competitions/${id}`),
    classement: (id: number, disciplineId: number) =>
      appeler<ReponseClassement>(`/competitions/${id}/classement?discipline=${disciplineId}`),
  },

  matchs: {
    /** Sans `competitionId`, tous les matchs ; avec, ceux de la compétition active. */
    lister: (competitionId?: number) =>
      appeler<MatchListe[]>(
        competitionId === undefined ? '/matchs' : `/matchs?competition=${competitionId}`,
      ),
    lire: (id: number) => appeler<MatchDetail>(`/matchs/${id}`),
    tableauDeBord: (id: number) => appeler<TableauMatch>(`/matchs/${id}/tableau-de-bord`),
    creer: (payload: MatchCreation) => envoyer<MatchListe>('POST', '/matchs', payload),
    modifier: (id: number, payload: MatchModification) =>
      envoyer<MatchListe>('PATCH', `/matchs/${id}`, payload),
    impact: (id: number) => appeler<ImpactSuppression>(`/matchs/${id}/impact-suppression`),
    supprimer: (id: number) => envoyer<void>('DELETE', `/matchs/${id}`),

    engagements: (id: number) => appeler<EngagementListe[]>(`/matchs/${id}/engagements`),
    engager: (id: number, payload: EngagementCreation) =>
      envoyer<{ id: number }>('POST', `/matchs/${id}/engagements`, payload),
  },

  engagements: {
    lire: (id: number) => appeler<EngagementDetail>(`/engagements/${id}`),
    modifier: (id: number, payload: EngagementModification) =>
      envoyer<EngagementListe>('PATCH', `/engagements/${id}`, payload),
    impact: (id: number) => appeler<ImpactSuppression>(`/engagements/${id}/impact-suppression`),
    supprimer: (id: number) => envoyer<void>('DELETE', `/engagements/${id}`),
    recalculer: (id: number) => envoyer<{ total: number }>('POST', `/engagements/${id}/recalculer`),

    /** Le geste central du smartphone : soumettre une série complète (§6.2). */
    soumettreSerie: (id: number, ordre: number, soumission: SoumissionSerie) =>
      envoyer<ReponseSoumission>('PUT', `/engagements/${id}/series/${ordre}/coups`, soumission),
  },

  postes: {
    engagementCourant: (id: number) =>
      appeler<{ engagementId: number; version: number; tireur: { nom: string; prenom: string } }>(
        `/postes/${id}/engagement-courant`,
      ),
  },
};
