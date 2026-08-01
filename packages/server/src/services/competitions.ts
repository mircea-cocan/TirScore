import type { CompetitionInitialisation } from '@tirscore/shared';
import { genererCalendrier } from '@tirscore/shared';
import { eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { competition, discipline, match, matchDiscipline, stand } from '../db/schema.js';
import { introuvable, requeteInvalide } from './erreurs.js';
import { activerCompetition } from './tableau-de-bord.js';

/**
 * Initialisation d'une compétition : la créer et engendrer son calendrier d'un seul geste.
 *
 * Les engagements ne sont pas engendrés — affecter les tireurs aux postes reste un geste de
 * préparation, propre à chaque match.
 */

export interface ResultatInitialisation {
  competition: typeof competition.$inferSelect;
  matchs: Array<typeof match.$inferSelect>;
}

export function initialiserCompetition(
  db: Db,
  payload: CompetitionInitialisation,
): ResultatInitialisation {
  const { calendrier } = payload;

  if (!db.select().from(stand).where(eq(stand.id, calendrier.standId)).get()) {
    throw introuvable('Stand', calendrier.standId);
  }

  const disciplines = db
    .select({ id: discipline.id })
    .from(discipline)
    .where(inArray(discipline.id, calendrier.disciplinesIds))
    .all();
  const manquantes = calendrier.disciplinesIds.filter(
    (id) => !disciplines.some((d) => d.id === id),
  );
  if (manquantes.length > 0) {
    throw requeteInvalide(`Disciplines introuvables : ${manquantes.join(', ')}`, { manquantes });
  }

  const moments = genererCalendrier(
    calendrier.premierMoment,
    calendrier.nbMatchs,
    calendrier.periodicite,
  );

  const cree = db.transaction((tx) => {
    const ligne = tx.insert(competition).values(payload.competition).returning().get();

    const matchs = moments.map((moment) => {
      const creeMatch = tx
        .insert(match)
        .values({
          competitionId: ligne.id,
          standId: calendrier.standId,
          moment,
          libelleCreneau: calendrier.libelleCreneau,
        })
        .returning()
        .get();

      tx.insert(matchDiscipline)
        .values(
          calendrier.disciplinesIds.map((disciplineId) => ({
            matchId: creeMatch.id,
            disciplineId,
          })),
        )
        .run();

      return creeMatch;
    });

    return { competition: ligne, matchs };
  });

  // Hors transaction : l'activation a sa propre transaction, qui doit voir la compétition écrite.
  if (payload.activer) {
    return { ...cree, competition: activerCompetition(db, cree.competition.id) };
  }
  return cree;
}
