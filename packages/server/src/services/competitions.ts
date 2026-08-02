import type { BilanInitialisation } from '@tirscore/shared';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { competition, coup, engagement, match, serie } from '../db/schema.js';
import { introuvable } from './erreurs.js';

/**
 * Initialisation d'une compétition : **vider ses matchs**.
 *
 * La compétition subsiste — nom, année, règle de classement, état actif. Seuls disparaissent ses
 * matchs et, par cascade, les engagements, séries et coups qui en dépendaient.
 *
 * Le geste sert à repartir d'une feuille blanche avant de réimporter une archive : l'import ne
 * supprime jamais rien, si bien qu'une version corrigée viendrait sinon cohabiter avec les matchs
 * de l'ancienne.
 */
export function viderMatchs(db: Db, competitionId: number): BilanInitialisation {
  if (!db.select().from(competition).where(eq(competition.id, competitionId)).get()) {
    throw introuvable('Compétition', competitionId);
  }

  return db.transaction((tx) => {
    const matchIds = tx
      .select({ id: match.id })
      .from(match)
      .where(eq(match.competitionId, competitionId))
      .all()
      .map((m) => m.id);

    if (matchIds.length === 0) {
      return { matchsSupprimes: 0, engagementsSupprimes: 0, coupsSupprimes: 0 };
    }

    const engagementIds = tx
      .select({ id: engagement.id })
      .from(engagement)
      .where(inArray(engagement.matchId, matchIds))
      .all()
      .map((e) => e.id);

    // On dénombre avant de supprimer : après la cascade, il n'y aurait plus rien à compter.
    // Seuls les coups réellement saisis sont comptés — un emplacement vide n'est pas une perte.
    const coupsSupprimes = engagementIds.length
      ? tx
          .select({ id: coup.id })
          .from(coup)
          .innerJoin(serie, eq(serie.id, coup.serieId))
          .where(and(inArray(serie.engagementId, engagementIds), isNotNull(coup.valeur)))
          .all().length
      : 0;

    tx.delete(match).where(eq(match.competitionId, competitionId)).run();

    return {
      matchsSupprimes: matchIds.length,
      engagementsSupprimes: engagementIds.length,
      coupsSupprimes,
    };
  });
}
