import {
  clubCreationSchema,
  clubModificationSchema,
  disciplineCreationSchema,
  disciplineModificationSchema,
  idParamSchema,
  postesStandSchema,
  standCreationSchema,
  standModificationSchema,
  tireurCreationSchema,
  tireurModificationSchema,
  typeSerieCreationSchema,
  typeSerieModificationSchema,
} from '@tirscore/shared';
import { and, asc, eq, gt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  club,
  discipline,
  disciplineTypeSerie,
  poste,
  stand,
  tireur,
  typeSerie,
} from '../db/schema.js';
import type { PhaseCreation } from '@tirscore/shared';
import { exigerExistence, modifier, supprimer } from '../services/crud.js';
import { chargerDiscipline, phasesParSerie } from '../services/disciplines.js';
import { impactSuppression } from '../services/impact-suppression.js';

/**
 * Référentiel : clubs, tireurs, stands/postes, catalogue des types de série, disciplines.
 * C'est l'étape 1 du découpage de développement (§10) — la base de tout le reste.
 *
 * Chaque entité expose son cycle complet, plus `GET …/impact-suppression` : la cascade étant
 * totale, l'administration annonce ce qu'une suppression emporte avant de la confirmer.
 */
export async function routesReferentiel(app: FastifyInstance): Promise<void> {
  const { db } = app;

  // --- Clubs -------------------------------------------------------------
  app.get('/clubs', async () => db.select().from(club).orderBy(asc(club.nom)).all());

  app.get('/clubs/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return exigerExistence(db, club, id, 'Club');
  });

  app.post('/clubs', async (requete, reponse) => {
    const payload = clubCreationSchema.parse(requete.body);
    const cree = db.insert(club).values(payload).returning().get();
    return reponse.status(201).send(cree);
  });

  app.patch('/clubs/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return modifier(db, club, id, clubModificationSchema.parse(requete.body), 'Club');
  });

  app.get('/clubs/:id/impact-suppression', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    exigerExistence(db, club, id, 'Club');
    return impactSuppression(db, 'club', id);
  });

  app.delete('/clubs/:id', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    supprimer(db, club, id, 'Club');
    return reponse.status(204).send();
  });

  // --- Tireurs -----------------------------------------------------------
  app.get('/tireurs', async () =>
    db
      .select({ tireur, clubNom: club.nom })
      .from(tireur)
      .innerJoin(club, eq(club.id, tireur.clubId))
      .orderBy(asc(tireur.nom), asc(tireur.prenom))
      .all()
      .map((ligne) => ({ ...ligne.tireur, clubNom: ligne.clubNom })),
  );

  app.get('/tireurs/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return exigerExistence(db, tireur, id, 'Tireur');
  });

  app.post('/tireurs', async (requete, reponse) => {
    const payload = tireurCreationSchema.parse(requete.body);
    const cree = db.insert(tireur).values(payload).returning().get();
    return reponse.status(201).send(cree);
  });

  app.patch('/tireurs/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return modifier(db, tireur, id, tireurModificationSchema.parse(requete.body), 'Tireur');
  });

  app.get('/tireurs/:id/impact-suppression', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    exigerExistence(db, tireur, id, 'Tireur');
    return impactSuppression(db, 'tireur', id);
  });

  app.delete('/tireurs/:id', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    supprimer(db, tireur, id, 'Tireur');
    return reponse.status(204).send();
  });

  // --- Stands et postes --------------------------------------------------
  app.get('/stands', async () =>
    db
      .select()
      .from(stand)
      .orderBy(asc(stand.distance), asc(stand.nom))
      .all()
      .map((ligne) => ({ ...ligne, postes: postesDuStand(ligne.id) })),
  );

  app.get('/stands/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const ligne = exigerExistence(db, stand, id, 'Stand');
    return { ...ligne, postes: postesDuStand(id) };
  });

  app.post('/stands', async (requete, reponse) => {
    const { nbPostes, ...payload } = standCreationSchema.parse(requete.body);

    const cree = db.transaction((tx) => {
      const ligne = tx.insert(stand).values(payload).returning().get();
      if (nbPostes && nbPostes > 0) {
        // Confort : créer un stand avec ses postes numérotés de 1 à N en une seule requête.
        tx.insert(poste)
          .values(
            Array.from({ length: nbPostes }, (_, i) => ({ standId: ligne.id, numero: i + 1 })),
          )
          .run();
      }
      return ligne;
    });

    return reponse.status(201).send({ ...cree, postes: postesDuStand(cree.id) });
  });

  app.patch('/stands/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const ligne = modifier(db, stand, id, standModificationSchema.parse(requete.body), 'Stand');
    return { ...ligne, postes: postesDuStand(id) };
  });

  /**
   * Redimensionne les postes d'un stand.
   * Réduire le nombre de postes supprime ceux en trop — et, par cascade, les engagements qui les
   * occupaient. Les postes conservés gardent leur identité, donc leurs engagements.
   */
  app.put('/stands/:id/postes', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const { nbPostes } = postesStandSchema.parse(requete.body);
    exigerExistence(db, stand, id, 'Stand');

    db.transaction((tx) => {
      const existants = tx
        .select()
        .from(poste)
        .where(eq(poste.standId, id))
        .orderBy(asc(poste.numero))
        .all();

      tx.delete(poste)
        .where(and(eq(poste.standId, id), gt(poste.numero, nbPostes)))
        .run();

      const manquants = Array.from({ length: nbPostes }, (_, i) => i + 1).filter(
        (numero) => !existants.some((p) => p.numero === numero),
      );
      if (manquants.length > 0) {
        tx.insert(poste)
          .values(manquants.map((numero) => ({ standId: id, numero })))
          .run();
      }
    });

    return { id, postes: postesDuStand(id) };
  });

  app.get('/stands/:id/impact-suppression', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    exigerExistence(db, stand, id, 'Stand');
    return impactSuppression(db, 'stand', id);
  });

  app.delete('/stands/:id', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    supprimer(db, stand, id, 'Stand');
    return reponse.status(204).send();
  });

  // --- Catalogue des types de série -------------------------------------
  app.get('/types-serie', async () =>
    db.select().from(typeSerie).orderBy(asc(typeSerie.nom)).all(),
  );

  app.get('/types-serie/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return exigerExistence(db, typeSerie, id, 'Type de série');
  });

  app.post('/types-serie', async (requete, reponse) => {
    const payload = typeSerieCreationSchema.parse(requete.body);
    const cree = db.insert(typeSerie).values(payload).returning().get();
    return reponse.status(201).send(cree);
  });

  app.patch('/types-serie/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return modifier(
      db,
      typeSerie,
      id,
      typeSerieModificationSchema.parse(requete.body),
      'Type de série',
    );
  });

  app.get('/types-serie/:id/impact-suppression', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    exigerExistence(db, typeSerie, id, 'Type de série');
    return impactSuppression(db, 'type-serie', id);
  });

  app.delete('/types-serie/:id', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    supprimer(db, typeSerie, id, 'Type de série');
    return reponse.status(204).send();
  });

  // --- Disciplines -------------------------------------------------------
  app.get('/disciplines', async () =>
    db
      .select()
      .from(discipline)
      .orderBy(asc(discipline.nom))
      .all()
      .map((ligne) => chargerDiscipline(db, ligne.id)),
  );

  app.get('/disciplines/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    return chargerDiscipline(db, id);
  });

  app.post('/disciplines', async (requete, reponse) => {
    const { nom, typesSerieIds, phases } = disciplineCreationSchema.parse(requete.body);

    const cree = db.transaction((tx) => {
      const ligne = tx.insert(discipline).values({ nom }).returning().get();
      tx.insert(disciplineTypeSerie)
        .values(enchainement(ligne.id, typesSerieIds, phases))
        .run();
      return ligne;
    });

    return reponse.status(201).send(chargerDiscipline(db, cree.id));
  });

  /** L'ordre de l'enchaînement est celui du tableau reçu ; les phases en découpent les tranches. */
  function enchainement(
    disciplineId: number,
    typesSerieIds: readonly number[],
    phases: PhaseCreation[] | undefined,
  ) {
    const decoupage = phasesParSerie(typesSerieIds.length, phases);
    return typesSerieIds.map((typeSerieId, index) => ({
      disciplineId,
      typeSerieId,
      ordre: index + 1,
      phaseNom: decoupage[index]?.nom ?? null,
      phaseOrdre: decoupage[index]?.ordre ?? null,
    }));
  }

  /**
   * Modifie une discipline. Fournir `typesSerieIds` remplace tout l'enchaînement.
   * Les engagements déjà créés gardent la structure générée à leur création : la rejouer en cours
   * de match effacerait des coups.
   */
  app.patch('/disciplines/:id', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    const { nom, typesSerieIds, phases } = disciplineModificationSchema.parse(requete.body);
    exigerExistence(db, discipline, id, 'Discipline');

    db.transaction((tx) => {
      if (nom !== undefined) {
        tx.update(discipline).set({ nom }).where(eq(discipline.id, id)).run();
      }
      if (typesSerieIds !== undefined) {
        tx.delete(disciplineTypeSerie).where(eq(disciplineTypeSerie.disciplineId, id)).run();
        tx.insert(disciplineTypeSerie)
          .values(enchainement(id, typesSerieIds, phases))
          .run();
      }
    });

    return chargerDiscipline(db, id);
  });

  app.get('/disciplines/:id/impact-suppression', async (requete) => {
    const { id } = idParamSchema.parse(requete.params);
    exigerExistence(db, discipline, id, 'Discipline');
    return impactSuppression(db, 'discipline', id);
  });

  app.delete('/disciplines/:id', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    supprimer(db, discipline, id, 'Discipline');
    return reponse.status(204).send();
  });

  function postesDuStand(standId: number) {
    return db
      .select()
      .from(poste)
      .where(eq(poste.standId, standId))
      .orderBy(asc(poste.numero))
      .all();
  }
}
