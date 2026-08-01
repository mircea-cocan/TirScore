import { idParamSchema } from '@tirscore/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  activerCompetition,
  competitionActive,
  detailStand,
  epinglerMatch,
  resumeStands,
} from '../services/tableau-de-bord.js';
import { requeteInvalide } from '../services/erreurs.js';

/**
 * Contexte actif de l'instance et tableau de bord (partie « Matchs »).
 *
 * Une seule compétition est active pour tout le club : elle donne son contexte au tableau de bord,
 * au classement général et à la saisie.
 */
export async function routesTableauDeBord(app: FastifyInstance): Promise<void> {
  const { db } = app;

  app.get('/competitions/active', async () => ({ competition: competitionActive(db) }));

  app.post('/competitions/:id/activer', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return activerCompetition(db, id);
  });

  const epingleSchema = z.object({ epingle: z.boolean() });

  app.put('/matchs/:id/epingle', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const { epingle } = epingleSchema.parse(requete.body);
    return epinglerMatch(db, id, epingle);
  });

  /** Résumé de tous les stands : ce qu'affiche le sélecteur. */
  app.get('/tableau-de-bord', async () => {
    const active = competitionActive(db);
    if (!active) {
      throw requeteInvalide(
        'Aucune compétition active. En désigner une depuis Configuration → Compétitions.',
      );
    }
    return { competition: active, stands: resumeStands(db, active.id) };
  });

  /** Détail d'un stand : le match actif et son classement live. */
  app.get('/stands/:id/tableau-de-bord', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const active = competitionActive(db);
    if (!active) {
      throw requeteInvalide(
        'Aucune compétition active. En désigner une depuis Configuration → Compétitions.',
      );
    }
    return { competition: active, ...detailStand(db, id, active.id) };
  });
}
