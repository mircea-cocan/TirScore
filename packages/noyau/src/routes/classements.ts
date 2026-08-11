import { classementQuerySchema, idParamSchema } from '@tirscore/shared';
import { calculerClassementCompetition } from '../services/classements.js';
import { route } from './table.js';

/** Classement calculé pour un couple (compétition, discipline) — §5.5, §6.1. */
export const routesClassements = [
  route('GET', '/competitions/:id/classement', ({ db, params, query }) => {
    const { id } = idParamSchema.parse(params);
    const { discipline } = classementQuerySchema.parse(query);

    const { competition, classements } = calculerClassementCompetition(db, id, discipline);

    return {
      competition: { id: competition.id, nom: competition.nom, annee: competition.annee },
      disciplineId: discipline,
      config: competition.classementConfig,
      classements,
    };
  }),
];
