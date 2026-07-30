import type {
  Classement,
  ClassementConfig,
  DepartConfig,
  DisciplineComplete,
  SerieCalculee,
  SoumissionSerie,
  TypeSerie,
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

async function appeler<T>(chemin: string, options?: RequestInit): Promise<T> {
  const reponse = await fetch(`${BASE}${chemin}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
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

  return (await reponse.json()) as T;
}

// ---------------------------------------------------------------------------
// Formes des réponses (sous-ensemble utile au client)
// ---------------------------------------------------------------------------

export interface Sante {
  statut: 'ok' | 'degrade';
  horodatage: string;
}

export interface TireurListe {
  id: number;
  licence: string;
  nom: string;
  prenom: string;
  clubNom: string;
}

export interface StandListe {
  id: number;
  nom: string;
  distance: number;
  postes: Array<{ id: number; numero: number }>;
}

export interface MatchListe {
  id: number;
  moment: string;
  libelleCreneau: string | null;
  competitionNom: string;
  standNom: string;
}

export interface MatchDetail {
  id: number;
  moment: string;
  disciplines: Array<{ id: number; nom: string }>;
  postes: Array<{ id: number; numero: number }>;
}

export interface EngagementListe {
  id: number;
  totalCalcule: number | null;
  version: number;
  tireur: { id: number; licence: string; nom: string; prenom: string };
  disciplineNom: string;
  posteNumero: number;
}

export interface EngagementDetail {
  id: number;
  matchId: number;
  posteId: number;
  version: number;
  total: number;
  complete: boolean;
  departConfig: DepartConfig;
  series: SerieCalculee[];
  /** Types de série de la discipline : portent le `scoringConfig` dont dérive le clavier. */
  typesSerie: TypeSerie[];
}

export interface ReponseSoumission {
  engagementId: number;
  version: number;
  total: number;
  complete: boolean;
  serie: SerieCalculee | null;
}

export interface ReponseClassement {
  competition: { id: number; nom: string; annee: number };
  disciplineId: number;
  config: ClassementConfig;
  classements: Classement[];
}

// ---------------------------------------------------------------------------
// Points d'accès
// ---------------------------------------------------------------------------

export const api = {
  sante: () => appeler<Sante>('/sante'),

  tireurs: () => appeler<TireurListe[]>('/tireurs'),
  stands: () => appeler<StandListe[]>('/stands'),
  disciplines: () => appeler<DisciplineComplete[]>('/disciplines'),
  competitions: () =>
    appeler<Array<{ id: number; nom: string; annee: number; type: string }>>('/competitions'),

  matchs: () => appeler<MatchListe[]>('/matchs'),
  match: (id: number) => appeler<MatchDetail>(`/matchs/${id}`),
  engagementsDuMatch: (id: number) => appeler<EngagementListe[]>(`/matchs/${id}/engagements`),

  engagement: (id: number) => appeler<EngagementDetail>(`/engagements/${id}`),
  engagementCourantDuPoste: (posteId: number) =>
    appeler<{ engagementId: number; version: number; tireur: { nom: string; prenom: string } }>(
      `/postes/${posteId}/engagement-courant`,
    ),

  /** Le geste central du smartphone : soumettre une série complète (§6.2). */
  soumettreSerie: (engagementId: number, ordre: number, soumission: SoumissionSerie) =>
    appeler<ReponseSoumission>(`/engagements/${engagementId}/series/${ordre}/coups`, {
      method: 'PUT',
      body: JSON.stringify(soumission),
    }),

  classement: (competitionId: number, disciplineId: number) =>
    appeler<ReponseClassement>(
      `/competitions/${competitionId}/classement?discipline=${disciplineId}`,
    ),
};
