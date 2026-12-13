import { idParamSchema } from '@tirscore/shared';
import { z } from 'zod';
import { requeteInvalide } from '../services/erreurs.js';
import {
  activerCompetition,
  competitionActive,
  detailStand,
  epinglerMatch,
  resumeStands,
  tableauDuMatch,
} from '../services/tableau-de-bord.js';
import { route } from './table.js';

/**
 * Contexte actif de l'instance et tableau de bord (partie « Matchs »).
 *
 * Une seule compétition est active pour tout le club : elle donne son contexte au tableau de bord,
 * au classement général et à la saisie.
 */

const epingleSchema = z.object({ epingle: z.boolean() });

/** Message unique : sans compétition active, ni le tableau de bord ni la saisie n'ont de sens. */
function exigerCompetitionActive(db: Parameters<typeof competitionActive>[0]) {
  const active = competitionActive(db);
  if (!active) {
    throw requeteInvalide(
      'Aucune compétition active. En désigner une depuis Configuration → Compétitions.',
    );
  }
  return active;
}

export const routesTableauDeBord = [
  route('GET', '/competitions/active', ({ db }) => ({ competition: competitionActive(db) })),

  route('POST', '/competitions/:id/activer', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    return activerCompetition(db, id);
  }),

  route('PUT', '/matchs/:id/epingle', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    const { epingle } = epingleSchema.parse(corps);
    return epinglerMatch(db, id, epingle);
  }),

  /** Résumé de tous les stands : ce qu'affiche le sélecteur. */
  route('GET', '/tableau-de-bord', ({ db }) => {
    const active = exigerCompetitionActive(db);
    return { competition: active, stands: resumeStands(db, active.id) };
  }),

  /** Détail d'un stand : le match actif et son classement live. */
  route('GET', '/stands/:id/tableau-de-bord', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    const active = exigerCompetitionActive(db);
    return { competition: active, ...detailStand(db, id, active.id) };
  }),

  /** Tableau d'un match choisi, qu'il soit actif ou non. */
  route('GET', '/matchs/:id/tableau-de-bord', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    return tableauDuMatch(db, id);
  }),
];
