import type {
  Competition,
  DocumentCompetition,
  ModeImport,
  RapportImportCompetition,
} from '@tirscore/shared';

/**
 * Transfert direct entre l'appareil autonome et le serveur du club (§4.5.b de sa conception).
 *
 * Ce module parle **explicitement** au serveur, sans passer par le transport courant. C'est voulu :
 * en mode autonome, tout le reste de l'application s'adresse au moteur embarqué, et un transfert
 * doit rester un geste conscient plutôt qu'un effet de bord.
 *
 * Aucune adresse en dur (§8) : la PWA est servie par le Pi, donc l'appeler en même origine suffit.
 * Loin du club, ces appels échouent — c'est précisément le signal que le serveur n'est pas là.
 */

const BASE = '/api';

/** Court : sur le réseau du club la réponse est immédiate, ailleurs il ne faut pas faire attendre. */
const DELAI_SONDE = 2500;

async function appelerServeur<T>(chemin: string, options?: RequestInit): Promise<T> {
  const reponse = await fetch(`${BASE}${chemin}`, {
    ...options,
    ...(options?.body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json', ...options.headers } }),
  });

  if (!reponse.ok) {
    const corps = (await reponse.json().catch(() => null)) as { message?: string } | null;
    throw new Error(corps?.message ?? `Le serveur a refusé la requête (HTTP ${reponse.status}).`);
  }
  return (await reponse.json()) as T;
}

/** Le serveur du club répond-il ? Sert à n'afficher le transfert direct que s'il est possible. */
export async function serveurJoignable(): Promise<boolean> {
  try {
    const reponse = await fetch(`${BASE}/sante`, { signal: AbortSignal.timeout(DELAI_SONDE) });
    return reponse.ok;
  } catch {
    return false;
  }
}

/** Compétitions présentes sur le serveur — celles qu'on peut emporter. */
export function competitionsDuClub(): Promise<Competition[]> {
  return appelerServeur<Competition[]>('/competitions');
}

/** Archive d'une compétition du serveur, prête à être importée dans l'appareil. */
export function tirerDuClub(competitionId: number): Promise<DocumentCompetition> {
  return appelerServeur<DocumentCompetition>(`/competitions/${competitionId}/export`);
}

/**
 * Verse une compétition de l'appareil dans le serveur du club.
 *
 * `apercu` d'abord, comme partout ailleurs : on annonce ce que l'import ferait avant de l'écrire.
 * Le serveur réapplique les coups par la voie de la saisie et **recalcule** les totaux ; ceux de
 * l'appareil ne sont jamais recopiés.
 */
export function pousserVersLeClub(
  document: DocumentCompetition,
  mode: ModeImport,
  apercu: boolean,
): Promise<RapportImportCompetition> {
  return appelerServeur<RapportImportCompetition>('/competitions/import', {
    method: 'POST',
    body: JSON.stringify({ document, mode, apercu }),
  });
}
