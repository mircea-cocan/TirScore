import { classementQuerySchema, idParamSchema } from '@tirscore/shared';
import type { FastifyInstance } from 'fastify';
import { calculerClassementCompetition } from '../services/classements.js';

/** Classement calculé pour un couple (compétition, discipline) — §5.5, §6.1. */
export async function routesClassements(app: FastifyInstance): Promise<void> {
  app.get('/competitions/:id/classement', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const { discipline } = classementQuerySchema.parse(requete.query);

    const { competition, classements } = calculerClassementCompetition(app.db, id, discipline);

    return {
      competition: { id: competition.id, nom: competition.nom, annee: competition.annee },
      disciplineId: discipline,
      config: competition.classementConfig,
      classements,
    };
  });
}
