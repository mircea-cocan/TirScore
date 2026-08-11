import {
  groupesDeSaisie,
  idParamSchema,
  serieParamsSchema,
  soumissionSerieSchema,
} from '@tirscore/shared';
import { chargerDiscipline } from '../services/disciplines.js';
import {
  chargerEngagement,
  recalculerEngagement,
  soumettreSerie,
} from '../services/engagements.js';
import { route } from './table.js';

/** Saisie : détail d'un engagement et soumission série par série (§6.1, §6.2). */
export const routesEngagements = [
  /** Détail, séries, coups, totaux. */
  route('GET', '/engagements/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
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
      /**
       * Séries à saisir ensemble (§6.2) : une entrée par groupe, `[[1, 2], [3]]`. Lu dans la
       * discipline, pas dans l'engagement — l'appariement n'entre dans aucun calcul, il ne mérite
       * donc pas l'instantané que réclame la phase.
       */
      groupesSaisie: groupesDeSaisie(discipline.typesSerie),
    };
  }),

  /**
   * Soumission d'une série complète — le geste central du smartphone.
   * Idempotente sur `(engagement, ordre)` : renvoyer une série corrige la précédente (§6.3).
   */
  route('PUT', '/engagements/:id/series/:ordre/coups', ({ db, params, corps }) => {
    const { id, ordre } = serieParamsSchema.parse(params);
    const soumission = soumissionSerieSchema.parse(corps);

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
  }),

  /** Reconstruction des totaux depuis les coups — les coups font foi (§5.4). */
  route('POST', '/engagements/:id/recalculer', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    const resultat = recalculerEngagement(db, id);
    return { engagementId: id, total: resultat.total, complete: resultat.complete };
  }),
];
