import {
  competitionCreationSchema,
  competitionModificationSchema,
  engagementCreationSchema,
  engagementModificationSchema,
  idParamSchema,
  matchCreationSchema,
  matchModificationSchema,
} from '@tirscore/shared';
import { and, asc, eq, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  competition,
  discipline,
  engagement,
  match,
  matchDiscipline,
  poste,
  stand,
  tireur,
} from '../db/schema.js';
import { viderMatchs } from '../services/competitions.js';
import { exigerExistence, modifier, supprimer } from '../services/crud.js';
import { creerEngagement, modifierEngagement } from '../services/engagements.js';
import { introuvable } from '../services/erreurs.js';
import { impactSuppression } from '../services/impact-suppression.js';
import { cree, route, sansContenu } from './table.js';

/** Compétitions, matchs et engagements — étape 3 du découpage (§10). */

/** `?competition=` restreint la liste : c'est ainsi que le client suit la compétition active. */
const filtreMatchsSchema = z.object({
  competition: z.coerce.number().int().positive().optional(),
});

export const routesMatchs = [
  // --- Compétitions ------------------------------------------------------
  route('GET', '/competitions', ({ db }) =>
    db.select().from(competition).orderBy(asc(competition.annee), asc(competition.nom)).all(),
  ),

  route('GET', '/competitions/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    return exigerExistence(db, competition, id, 'Compétition');
  }),

  route('POST', '/competitions', ({ db, corps }) => {
    const payload = competitionCreationSchema.parse(corps);
    return cree(db.insert(competition).values(payload).returning().get());
  }),

  /**
   * Initialise une compétition : supprime tous ses matchs, elle-même subsistant.
   * Sert à repartir propre avant de réimporter une archive, l'import n'effaçant jamais rien.
   */
  route('DELETE', '/competitions/:id/matchs', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    return viderMatchs(db, id);
  }),

  route('PATCH', '/competitions/:id', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    return modifier(db, competition, id, competitionModificationSchema.parse(corps), 'Compétition');
  }),

  route('GET', '/competitions/:id/impact-suppression', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    exigerExistence(db, competition, id, 'Compétition');
    return impactSuppression(db, 'competition', id);
  }),

  route('DELETE', '/competitions/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    supprimer(db, competition, id, 'Compétition');
    return sansContenu();
  }),

  // --- Matchs ------------------------------------------------------------
  route('GET', '/matchs', ({ db, query }) => {
    const { competition: competitionId } = filtreMatchsSchema.parse(query);

    return db
      .select({ match, competitionNom: competition.nom, standNom: stand.nom })
      .from(match)
      .innerJoin(competition, eq(competition.id, match.competitionId))
      .innerJoin(stand, eq(stand.id, match.standId))
      .where(competitionId === undefined ? undefined : eq(match.competitionId, competitionId))
      .orderBy(asc(match.moment))
      .all()
      .map((ligne) => ({
        ...ligne.match,
        competitionNom: ligne.competitionNom,
        standNom: ligne.standNom,
      }));
  }),

  /** Structure du match : disciplines proposées et postes du stand (§6.1). */
  route('GET', '/matchs/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);

    const ligne = db
      .select({ match, competition, stand })
      .from(match)
      .innerJoin(competition, eq(competition.id, match.competitionId))
      .innerJoin(stand, eq(stand.id, match.standId))
      .where(eq(match.id, id))
      .get();
    if (!ligne) throw introuvable('Match', id);

    const disciplines = db
      .select({ id: discipline.id, nom: discipline.nom })
      .from(matchDiscipline)
      .innerJoin(discipline, eq(discipline.id, matchDiscipline.disciplineId))
      .where(eq(matchDiscipline.matchId, id))
      .orderBy(asc(discipline.nom))
      .all();

    const postes = db
      .select()
      .from(poste)
      .where(eq(poste.standId, ligne.stand.id))
      .orderBy(asc(poste.numero))
      .all();

    return {
      ...ligne.match,
      competition: ligne.competition,
      stand: ligne.stand,
      disciplines,
      postes,
    };
  }),

  route('POST', '/matchs', ({ db, corps }) => {
    const { disciplinesIds, ...payload } = matchCreationSchema.parse(corps);

    const ligneCreee = db.transaction((tx) => {
      const ligne = tx.insert(match).values(payload).returning().get();
      tx.insert(matchDiscipline)
        .values(disciplinesIds.map((disciplineId) => ({ matchId: ligne.id, disciplineId })))
        .run();
      return ligne;
    });

    return cree(ligneCreee);
  }),

  /** Modifie un match. Fournir `disciplinesIds` remplace les disciplines proposées. */
  route('PATCH', '/matchs/:id', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    const { disciplinesIds, ...champs } = matchModificationSchema.parse(corps);
    exigerExistence(db, match, id, 'Match');

    db.transaction((tx) => {
      const aModifier = Object.fromEntries(
        Object.entries(champs).filter(([, v]) => v !== undefined),
      );
      if (Object.keys(aModifier).length > 0) {
        tx.update(match).set(aModifier).where(eq(match.id, id)).run();
      }
      if (disciplinesIds !== undefined) {
        tx.delete(matchDiscipline).where(eq(matchDiscipline.matchId, id)).run();
        tx.insert(matchDiscipline)
          .values(disciplinesIds.map((disciplineId) => ({ matchId: id, disciplineId })))
          .run();

        // Aucune clé étrangère ne relie l'engagement à `match_discipline` : c'est donc ici qu'on
        // maintient l'invariant « la discipline d'un engagement est proposée par son match ».
        // Les engagements devenus incohérents sont supprimés, avec leurs coups.
        tx.delete(engagement)
          .where(
            and(eq(engagement.matchId, id), notInArray(engagement.disciplineId, disciplinesIds)),
          )
          .run();
      }
    });

    return exigerExistence(db, match, id, 'Match');
  }),

  route('GET', '/matchs/:id/impact-suppression', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    exigerExistence(db, match, id, 'Match');
    return impactSuppression(db, 'match', id);
  }),

  route('DELETE', '/matchs/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    supprimer(db, match, id, 'Match');
    return sansContenu();
  }),

  /** Engagements du match — vue serveur / affichage (§6.1). */
  route('GET', '/matchs/:id/engagements', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);

    return db
      .select({
        engagement,
        tireur,
        disciplineNom: discipline.nom,
        posteNumero: poste.numero,
      })
      .from(engagement)
      .innerJoin(tireur, eq(tireur.id, engagement.tireurId))
      .innerJoin(discipline, eq(discipline.id, engagement.disciplineId))
      .innerJoin(poste, eq(poste.id, engagement.posteId))
      .where(eq(engagement.matchId, id))
      .orderBy(asc(poste.numero))
      .all()
      .map((ligne) => ({
        ...ligne.engagement,
        tireur: {
          id: ligne.tireur.id,
          licence: ligne.tireur.licence,
          nom: ligne.tireur.nom,
          prenom: ligne.tireur.prenom,
        },
        disciplineNom: ligne.disciplineNom,
        posteNumero: ligne.posteNumero,
      }));
  }),

  /** Affectation d'un tireur à un poste : crée l'engagement et génère sa structure (§5.1). */
  route('POST', '/matchs/:id/engagements', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    const payload = engagementCreationSchema.parse(corps);

    const engagementId = creerEngagement(db, id, payload);
    return cree({ id: engagementId });
  }),

  /**
   * Modifie une affectation : changer de tireur, de poste, de relais ou de discipline.
   * Changer la discipline régénère la structure de séries et perd les coups saisis : refusé sans
   * `forcer: true`.
   */
  route('PATCH', '/engagements/:id', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    const payload = engagementModificationSchema.parse(corps);
    return modifierEngagement(db, id, payload);
  }),

  route('GET', '/engagements/:id/impact-suppression', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    exigerExistence(db, engagement, id, 'Engagement');
    return impactSuppression(db, 'engagement', id);
  }),

  route('DELETE', '/engagements/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    supprimer(db, engagement, id, 'Engagement');
    return sansContenu();
  }),

  /** Ce que le téléphone du poste doit saisir (§6.1) : l'engagement courant du poste. */
  route('GET', '/postes/:id/engagement-courant', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);

    // Un poste est occupé par un seul tireur par match ; on retient le match le plus récent.
    const ligne = db
      .select({ engagement, match, tireur, disciplineNom: discipline.nom })
      .from(engagement)
      .innerJoin(match, eq(match.id, engagement.matchId))
      .innerJoin(tireur, eq(tireur.id, engagement.tireurId))
      .innerJoin(discipline, eq(discipline.id, engagement.disciplineId))
      .where(eq(engagement.posteId, id))
      .orderBy(asc(match.moment))
      .all()
      .at(-1);

    if (!ligne) throw introuvable(`Engagement courant du poste ${id}`);

    return {
      engagementId: ligne.engagement.id,
      matchId: ligne.match.id,
      moment: ligne.match.moment,
      disciplineNom: ligne.disciplineNom,
      tireur: {
        id: ligne.tireur.id,
        licence: ligne.tireur.licence,
        nom: ligne.tireur.nom,
        prenom: ligne.tireur.prenom,
      },
      version: ligne.engagement.version,
    };
  }),
];
