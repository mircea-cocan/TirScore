import { idParamSchema, serieParamsSchema, soumissionSerieSchema } from '@tirscore/shared';
import type { FastifyInstance } from 'fastify';
import { chargerDiscipline } from '../services/disciplines.js';
import {
  chargerEngagement,
  recalculerEngagement,
  soumettreSerie,
} from '../services/engagements.js';

/** Saisie : détail d'un engagement et soumission série par série (§6.1, §6.2). */
export async function routesEngagements(app: FastifyInstance): Promise<void> {
  const { db } = app;

  /** Détail, séries, coups, totaux. */
  app.get('/engagements/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const { engagement, resultat } = chargerEngagement(db, id);
    // Les types de série accompagnent le détail : le clavier de saisie du téléphone se construit
    // depuis `scoringConfig`, sans réécrire les valeurs autorisées côté client.
    const discipline = chargerDiscipline(db, engagement.disciplineId);

    return {
      id: engagement.id,
      tireurId: engagement.tireurId,
      matchId: engagement.matchId,
      disciplineId: engagement.disciplineId,
      posteId: engagement.posteId,
      relais: engagement.relais,
      version: engagement.version,
      total: resultat.total,
      complete: resultat.complete,
      departConfig: resultat.departConfig,
      series: resultat.series,
      /** Sous-totaux par phase (§9) ; vide si la discipline ne découpe pas ses séries. */
      phases: resultat.phases,
      typesSerie: discipline.typesSerie.map((t) => t.typeSerie),
    };
  });

  /**
   * Soumission d'une série complète — le geste central du smartphone.
   * Idempotente sur `(engagement, ordre)` : renvoyer une série corrige la précédente (§6.3).
   */
  app.put('/engagements/:id/series/:ordre/coups', async (requete) => {
    const { id, ordre } = serieParamsSchema.parse(requete.params);
    const soumission = soumissionSerieSchema.parse(requete.body);

    const { version, resultat } = soumettreSerie(db, id, ordre, soumission);

    return {
      engagementId: id,
      version,
      total: resultat.total,
      complete: resultat.complete,
      departConfig: resultat.departConfig,
      phases: resultat.phases,
      serie: resultat.series.find((s) => s.ordre === ordre) ?? null,
    };
  });

  /** Reconstruction des totaux depuis les coups — les coups font foi (§5.4). */
  app.post('/engagements/:id/recalculer', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const resultat = recalculerEngagement(db, id);
    return { engagementId: id, total: resultat.total, complete: resultat.complete };
  });
}
