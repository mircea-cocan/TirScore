import type { PhaseCreation } from '@tirscore/shared';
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
import type { Db } from '../db/types.js';
import {
  club,
  discipline,
  disciplineTypeSerie,
  poste,
  stand,
  tireur,
  typeSerie,
} from '../db/schema.js';
import { exigerExistence, modifier, supprimer } from '../services/crud.js';
import { chargerDiscipline, phasesParSerie } from '../services/disciplines.js';
import { impactSuppression } from '../services/impact-suppression.js';
import { cree, route, sansContenu } from './table.js';

/**
 * Référentiel : clubs, tireurs, stands/postes, catalogue des types de série, disciplines.
 * C'est l'étape 1 du découpage de développement (§10) — la base de tout le reste.
 *
 * Chaque entité expose son cycle complet, plus `GET …/impact-suppression` : la cascade étant
 * totale, l'administration annonce ce qu'une suppression emporte avant de la confirmer.
 */

function postesDuStand(db: Db, standId: number) {
  return db.select().from(poste).where(eq(poste.standId, standId)).orderBy(asc(poste.numero)).all();
}

/** L'ordre de l'enchaînement est celui du tableau reçu ; les phases en découpent les tranches. */
function enchainement(
  disciplineId: number,
  typesSerieIds: readonly number[],
  phases: PhaseCreation[] | undefined,
  appariements: number[] | undefined,
) {
  const decoupage = phasesParSerie(typesSerieIds.length, phases);
  const apparies = new Set(appariements ?? []);
  return typesSerieIds.map((typeSerieId, index) => ({
    disciplineId,
    typeSerieId,
    ordre: index + 1,
    phaseNom: decoupage[index]?.nom ?? null,
    phaseOrdre: decoupage[index]?.ordre ?? null,
    apparieSuivante: apparies.has(index + 1),
  }));
}

export const routesReferentiel = [
  // --- Clubs -------------------------------------------------------------
  route('GET', '/clubs', ({ db }) => db.select().from(club).orderBy(asc(club.nom)).all()),

  route('GET', '/clubs/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    return exigerExistence(db, club, id, 'Club');
  }),

  route('POST', '/clubs', ({ db, corps }) => {
    const payload = clubCreationSchema.parse(corps);
    return cree(db.insert(club).values(payload).returning().get());
  }),

  route('PATCH', '/clubs/:id', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    return modifier(db, club, id, clubModificationSchema.parse(corps), 'Club');
  }),

  route('GET', '/clubs/:id/impact-suppression', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    exigerExistence(db, club, id, 'Club');
    return impactSuppression(db, 'club', id);
  }),

  route('DELETE', '/clubs/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    supprimer(db, club, id, 'Club');
    return sansContenu();
  }),

  // --- Tireurs -----------------------------------------------------------
  route('GET', '/tireurs', ({ db }) =>
    db
      .select({ tireur, clubNom: club.nom })
      .from(tireur)
      .innerJoin(club, eq(club.id, tireur.clubId))
      .orderBy(asc(tireur.nom), asc(tireur.prenom))
      .all()
      .map((ligne) => ({ ...ligne.tireur, clubNom: ligne.clubNom })),
  ),

  route('GET', '/tireurs/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    return exigerExistence(db, tireur, id, 'Tireur');
  }),

  route('POST', '/tireurs', ({ db, corps }) => {
    const payload = tireurCreationSchema.parse(corps);
    return cree(db.insert(tireur).values(payload).returning().get());
  }),

  route('PATCH', '/tireurs/:id', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    return modifier(db, tireur, id, tireurModificationSchema.parse(corps), 'Tireur');
  }),

  route('GET', '/tireurs/:id/impact-suppression', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    exigerExistence(db, tireur, id, 'Tireur');
    return impactSuppression(db, 'tireur', id);
  }),

  route('DELETE', '/tireurs/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    supprimer(db, tireur, id, 'Tireur');
    return sansContenu();
  }),

  // --- Stands et postes --------------------------------------------------
  route('GET', '/stands', ({ db }) =>
    db
      .select()
      .from(stand)
      .orderBy(asc(stand.distance), asc(stand.nom))
      .all()
      .map((ligne) => ({ ...ligne, postes: postesDuStand(db, ligne.id) })),
  ),

  route('GET', '/stands/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    const ligne = exigerExistence(db, stand, id, 'Stand');
    return { ...ligne, postes: postesDuStand(db, id) };
  }),

  route('POST', '/stands', ({ db, corps }) => {
    const { nbPostes, ...payload } = standCreationSchema.parse(corps);

    const ligneCreee = db.transaction((tx) => {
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

    return cree({ ...ligneCreee, postes: postesDuStand(db, ligneCreee.id) });
  }),

  route('PATCH', '/stands/:id', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    const ligne = modifier(db, stand, id, standModificationSchema.parse(corps), 'Stand');
    return { ...ligne, postes: postesDuStand(db, id) };
  }),

  /**
   * Redimensionne les postes d'un stand.
   * Réduire le nombre de postes supprime ceux en trop — et, par cascade, les engagements qui les
   * occupaient. Les postes conservés gardent leur identité, donc leurs engagements.
   */
  route('PUT', '/stands/:id/postes', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    const { nbPostes } = postesStandSchema.parse(corps);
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

    return { id, postes: postesDuStand(db, id) };
  }),

  route('GET', '/stands/:id/impact-suppression', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    exigerExistence(db, stand, id, 'Stand');
    return impactSuppression(db, 'stand', id);
  }),

  route('DELETE', '/stands/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    supprimer(db, stand, id, 'Stand');
    return sansContenu();
  }),

  // --- Catalogue des types de série -------------------------------------
  route('GET', '/types-serie', ({ db }) =>
    db.select().from(typeSerie).orderBy(asc(typeSerie.nom)).all(),
  ),

  route('GET', '/types-serie/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    return exigerExistence(db, typeSerie, id, 'Type de série');
  }),

  route('POST', '/types-serie', ({ db, corps }) => {
    const payload = typeSerieCreationSchema.parse(corps);
    return cree(db.insert(typeSerie).values(payload).returning().get());
  }),

  route('PATCH', '/types-serie/:id', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    return modifier(db, typeSerie, id, typeSerieModificationSchema.parse(corps), 'Type de série');
  }),

  route('GET', '/types-serie/:id/impact-suppression', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    exigerExistence(db, typeSerie, id, 'Type de série');
    return impactSuppression(db, 'type-serie', id);
  }),

  route('DELETE', '/types-serie/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    supprimer(db, typeSerie, id, 'Type de série');
    return sansContenu();
  }),

  // --- Disciplines -------------------------------------------------------
  route('GET', '/disciplines', ({ db }) =>
    db
      .select()
      .from(discipline)
      .orderBy(asc(discipline.nom))
      .all()
      .map((ligne) => chargerDiscipline(db, ligne.id)),
  ),

  route('GET', '/disciplines/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    return chargerDiscipline(db, id);
  }),

  route('POST', '/disciplines', ({ db, corps }) => {
    const { nom, typesSerieIds, phases, appariements } = disciplineCreationSchema.parse(corps);

    const ligneCreee = db.transaction((tx) => {
      const ligne = tx.insert(discipline).values({ nom }).returning().get();
      tx.insert(disciplineTypeSerie)
        .values(enchainement(ligne.id, typesSerieIds, phases, appariements))
        .run();
      return ligne;
    });

    return cree(chargerDiscipline(db, ligneCreee.id));
  }),

  /**
   * Modifie une discipline. Fournir `typesSerieIds` remplace tout l'enchaînement.
   * Les engagements déjà créés gardent la structure générée à leur création : la rejouer en cours
   * de match effacerait des coups.
   */
  route('PATCH', '/disciplines/:id', ({ db, params, corps }) => {
    const { id } = idParamSchema.parse(params);
    const { nom, typesSerieIds, phases, appariements } = disciplineModificationSchema.parse(corps);
    exigerExistence(db, discipline, id, 'Discipline');

    db.transaction((tx) => {
      if (nom !== undefined) {
        tx.update(discipline).set({ nom }).where(eq(discipline.id, id)).run();
      }
      if (typesSerieIds !== undefined) {
        tx.delete(disciplineTypeSerie).where(eq(disciplineTypeSerie.disciplineId, id)).run();
        tx.insert(disciplineTypeSerie)
          .values(enchainement(id, typesSerieIds, phases, appariements))
          .run();
      }
    });

    return chargerDiscipline(db, id);
  }),

  route('GET', '/disciplines/:id/impact-suppression', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    exigerExistence(db, discipline, id, 'Discipline');
    return impactSuppression(db, 'discipline', id);
  }),

  route('DELETE', '/disciplines/:id', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    supprimer(db, discipline, id, 'Discipline');
    return sansContenu();
  }),
];
