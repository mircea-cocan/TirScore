import {
  competitionCreationSchema,
  competitionInitialisationSchema,
  competitionModificationSchema,
  engagementCreationSchema,
  engagementModificationSchema,
  idParamSchema,
  matchCreationSchema,
  matchModificationSchema,
} from '@tirscore/shared';
import { and, asc, eq, notInArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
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
import { initialiserCompetition } from '../services/competitions.js';
import { exigerExistence, modifier, supprimer } from '../services/crud.js';
import { creerEngagement, modifierEngagement } from '../services/engagements.js';
import { introuvable } from '../services/erreurs.js';
import { impactSuppression } from '../services/impact-suppression.js';

/** Compétitions, matchs et engagements — étape 3 du découpage (§10). */
export async function routesMatchs(app: FastifyInstance): Promise<void> {
  const { db } = app;

  // --- Compétitions ------------------------------------------------------
  app.get('/competitions', async () =>
    db.select().from(competition).orderBy(asc(competition.annee), asc(competition.nom)).all(),
  );

  app.get('/competitions/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return exigerExistence(db, competition, id, 'Compétition');
  });

  app.post('/competitions', async (requete, reponse) => {
    const payload = competitionCreationSchema.parse(requete.body);
    const cree = db.insert(competition).values(payload).returning().get();
    return reponse.status(201).send(cree);
  });

  /** Crée une compétition et engendre son calendrier de matchs d'un seul geste. */
  app.post('/competitions/initialiser', async (requete, reponse) => {
    const payload = competitionInitialisationSchema.parse(requete.body);
    return reponse.status(201).send(initialiserCompetition(db, payload));
  });

  app.patch('/competitions/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return modifier(
      db,
      competition,
      id,
      competitionModificationSchema.parse(requete.body),
      'Compétition',
    );
  });

  app.get('/competitions/:id/impact-suppression', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    exigerExistence(db, competition, id, 'Compétition');
    return impactSuppression(db, 'competition', id);
  });

  app.delete('/competitions/:id', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    supprimer(db, competition, id, 'Compétition');
    return reponse.status(204).send();
  });

  // --- Matchs ------------------------------------------------------------
  /** `?competition=` restreint la liste : c'est ainsi que le client suit la compétition active. */
  const filtreMatchsSchema = z.object({
    competition: z.coerce.number().int().positive().optional(),
  });

  app.get('/matchs', async (requete) => {
    const { competition: competitionId } = filtreMatchsSchema.parse(requete.query);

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
  });

  /** Structure du match : disciplines proposées et postes du stand (§6.1). */
  app.get('/matchs/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);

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
  });

  app.post('/matchs', async (requete, reponse) => {
    const { disciplinesIds, ...payload } = matchCreationSchema.parse(requete.body);

    const cree = db.transaction((tx) => {
      const ligne = tx.insert(match).values(payload).returning().get();
      tx.insert(matchDiscipline)
        .values(disciplinesIds.map((disciplineId) => ({ matchId: ligne.id, disciplineId })))
        .run();
      return ligne;
    });

    return reponse.status(201).send(cree);
  });

  /** Modifie un match. Fournir `disciplinesIds` remplace les disciplines proposées. */
  app.patch('/matchs/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const { disciplinesIds, ...champs } = matchModificationSchema.parse(requete.body);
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
  });

  app.get('/matchs/:id/impact-suppression', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    exigerExistence(db, match, id, 'Match');
    return impactSuppression(db, 'match', id);
  });

  app.delete('/matchs/:id', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    supprimer(db, match, id, 'Match');
    return reponse.status(204).send();
  });

  /** Engagements du match — vue serveur / affichage (§6.1). */
  app.get('/matchs/:id/engagements', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);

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
  });

  /** Affectation d'un tireur à un poste : crée l'engagement et génère sa structure (§5.1). */
  app.post('/matchs/:id/engagements', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    const payload = engagementCreationSchema.parse(requete.body);

    const engagementId = creerEngagement(db, id, payload);
    return reponse.status(201).send({ id: engagementId });
  });

  /**
   * Modifie une affectation : changer de tireur, de poste, de relais ou de discipline.
   * Changer la discipline régénère la structure de séries et perd les coups saisis : refusé sans
   * `forcer: true`.
   */
  app.patch('/engagements/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const payload = engagementModificationSchema.parse(requete.body);
    return modifierEngagement(db, id, payload);
  });

  app.get('/engagements/:id/impact-suppression', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    exigerExistence(db, engagement, id, 'Engagement');
    return impactSuppression(db, 'engagement', id);
  });

  app.delete('/engagements/:id', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    supprimer(db, engagement, id, 'Engagement');
    return reponse.status(204).send();
  });

  /** Ce que le téléphone du poste doit saisir (§6.1) : l'engagement courant du poste. */
  app.get('/postes/:id/engagement-courant', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);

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
  });
}
