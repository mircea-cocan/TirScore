/**
 * Match actif d'un stand.
 *
 * Le stand est ce qui existe physiquement ; le match qui s'y déroule change dans la journée.
 * Le tableau de bord a donc besoin de savoir, pour chaque stand, quel match regarder.
 *
 * Deux règles, dans cet ordre :
 *
 * 1. **Épingle.** Un match explicitement épinglé l'emporte, quelle que soit l'heure. C'est le
 *    rattrapage : match reporté, deux vagues le même jour, préparation d'un match de l'après-midi.
 * 2. **Déduction.** Sinon, le match le plus récent du stand dont l'heure est passée — **et
 *    seulement dans la journée en cours**. Sans cette borne, un stand inoccupé afficherait
 *    indéfiniment le match du mois dernier, et le tableau de bord mentirait.
 *
 * Rien n'est stocké côté résultat : seule l'épingle l'est, et uniquement quand elle est posée.
 */

export interface MatchCandidat {
  id: number;
  standId: number;
  /** `YYYY-MM-DDTHH:mm`, heure locale du club. */
  moment: string;
  epingle: boolean;
}

export type SourceMatchActif = 'epingle' | 'deduit';

export interface MatchActif<T extends MatchCandidat = MatchCandidat> {
  /** Le match à afficher, ou `null` si le stand ne tire pas aujourd'hui. */
  match: T | null;
  /** D'où vient le choix, pour que l'interface puisse le dire. */
  source: SourceMatchActif | null;
  /** Prochain match programmé sur ce stand, à venir. */
  prochain: T | null;
}

/**
 * Horodatage local au format des `moment` stockés.
 * On reste en texte : la comparaison lexicographique de deux `YYYY-MM-DDTHH:mm` est chronologique,
 * ce qui évite toute conversion de fuseau entre le Pi, les téléphones et la base.
 */
export function horodatageLocal(date: Date): string {
  const deuxChiffres = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${deuxChiffres(date.getMonth() + 1)}-${deuxChiffres(date.getDate())}` +
    `T${deuxChiffres(date.getHours())}:${deuxChiffres(date.getMinutes())}`
  );
}

/** Jour civil d'un horodatage : `YYYY-MM-DD`. */
export function jourDe(moment: string): string {
  return moment.slice(0, 10);
}

/**
 * Choisit le match actif parmi les matchs d'**un seul** stand.
 * L'appelant filtre en amont (par stand, et par compétition active).
 */
export function choisirMatchActif<T extends MatchCandidat>(
  matchs: readonly T[],
  maintenant: Date = new Date(),
): MatchActif<T> {
  const instant = horodatageLocal(maintenant);
  const aujourdhui = jourDe(instant);

  const ordonnes = [...matchs].sort((a, b) => a.moment.localeCompare(b.moment));
  const prochain = ordonnes.find((m) => m.moment > instant) ?? null;

  const epingle = ordonnes.find((m) => m.epingle);
  if (epingle) return { match: epingle, source: 'epingle', prochain };

  // Le plus récent parmi ceux commencés aujourd'hui.
  const commences = ordonnes.filter((m) => m.moment <= instant && jourDe(m.moment) === aujourdhui);
  const deduit = commences.at(-1) ?? null;

  return { match: deduit, source: deduit ? 'deduit' : null, prochain };
}

/** Répartit les matchs par stand, puis applique la règle à chacun. */
export function matchsActifsParStand<T extends MatchCandidat>(
  matchs: readonly T[],
  standIds: readonly number[],
  maintenant: Date = new Date(),
): Map<number, MatchActif<T>> {
  const parStand = new Map<number, T[]>();
  for (const match of matchs) {
    const liste = parStand.get(match.standId);
    if (liste) liste.push(match);
    else parStand.set(match.standId, [match]);
  }

  return new Map(
    standIds.map((standId) => [
      standId,
      choisirMatchActif(parStand.get(standId) ?? [], maintenant),
    ]),
  );
}
