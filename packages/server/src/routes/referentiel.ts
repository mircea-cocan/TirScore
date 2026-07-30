import {
  clubCreationSchema,
  disciplineCreationSchema,
  idParamSchema,
  standCreationSchema,
  tireurCreationSchema,
  typeSerieCreationSchema,
} from '@tirscore/shared';
import { asc, eq } from 'drizzle-orm';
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
import { chargerDiscipline } from '../services/disciplines.js';

/**
 * Référentiel : clubs, tireurs, stands/postes, catalogue des types de série, disciplines.
 * C'est l'étape 1 du découpage de développement (§10) — la base de tout le reste.
 */
export async function routesReferentiel(app: FastifyInstance): Promise<void> {
  const { db } = app;

  // --- Clubs -------------------------------------------------------------
  app.get('/clubs', async () => db.select().from(club).orderBy(asc(club.nom)).all());

  app.post('/clubs', async (requete, reponse) => {
    const payload = clubCreationSchema.parse(requete.body);
    const cree = db.insert(club).values(payload).returning().get();
    return reponse.status(201).send(cree);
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

  app.post('/tireurs', async (requete, reponse) => {
    const payload = tireurCreationSchema.parse(requete.body);
    const cree = db.insert(tireur).values(payload).returning().get();
    return reponse.status(201).send(cree);
  });

  // --- Stands et postes --------------------------------------------------
  app.get('/stands', async () =>
    db
      .select()
      .from(stand)
      .orderBy(asc(stand.distance), asc(stand.nom))
      .all()
      .map((ligne) => ({
        ...ligne,
        postes: db
          .select()
          .from(poste)
          .where(eq(poste.standId, ligne.id))
          .orderBy(asc(poste.numero))
          .all(),
      })),
  );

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

    return reponse.status(201).send(cree);
  });

  // --- Catalogue des types de série -------------------------------------
  app.get('/types-serie', async () =>
    db.select().from(typeSerie).orderBy(asc(typeSerie.nom)).all(),
  );

  app.post('/types-serie', async (requete, reponse) => {
    const payload = typeSerieCreationSchema.parse(requete.body);
    const cree = db.insert(typeSerie).values(payload).returning().get();
    return reponse.status(201).send(cree);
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
    const { nom, typesSerieIds } = disciplineCreationSchema.parse(requete.body);

    const cree = db.transaction((tx) => {
      const ligne = tx.insert(discipline).values({ nom }).returning().get();
      // L'ordre de l'enchaînement est celui du tableau reçu.
      tx.insert(disciplineTypeSerie)
        .values(
          typesSerieIds.map((typeSerieId, index) => ({
            disciplineId: ligne.id,
            typeSerieId,
            ordre: index + 1,
          })),
        )
        .run();
      return ligne;
    });

    return reponse.status(201).send(chargerDiscipline(db, cree.id));
  });
}
