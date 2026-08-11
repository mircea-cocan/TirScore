import type {
  DisciplineComplete,
  Phase,
  PhaseCreation,
  TypeSerie as TypeSerieDomaine,
} from '@tirscore/shared';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/types.js';
import { discipline, disciplineTypeSerie, typeSerie } from '../db/schema.js';
import { introuvable } from './erreurs.js';

/**
 * better-sqlite3 est synchrone : les services utilisent `.all()` / `.get()` / `.run()` plutôt que
 * `await`. C'est aussi ce qu'exige `db.transaction()`, dont le corps doit être synchrone.
 */

/** Conversion d'une ligne `type_serie` vers le type attendu par le moteur de score. */
export function versTypeSerieDomaine(ligne: typeof typeSerie.$inferSelect): TypeSerieDomaine {
  return {
    id: ligne.id,
    nom: ligne.nom,
    familleScore: ligne.familleScore,
    cible: ligne.cible,
    nbCoups: ligne.nbCoups,
    nbCoupsRetenus: ligne.nbCoupsRetenus,
    scoringConfig: ligne.scoringConfig,
  };
}

/** Charge une discipline avec son enchaînement ordonné de types de série. */
export function chargerDiscipline(db: Db, disciplineId: number): DisciplineComplete {
  const ligne = db.select().from(discipline).where(eq(discipline.id, disciplineId)).get();
  if (!ligne) throw introuvable('Discipline', disciplineId);

  const enchainement = db
    .select({
      ordre: disciplineTypeSerie.ordre,
      phaseNom: disciplineTypeSerie.phaseNom,
      phaseOrdre: disciplineTypeSerie.phaseOrdre,
      apparieSuivante: disciplineTypeSerie.apparieSuivante,
      typeSerie,
    })
    .from(disciplineTypeSerie)
    .innerJoin(typeSerie, eq(typeSerie.id, disciplineTypeSerie.typeSerieId))
    .where(eq(disciplineTypeSerie.disciplineId, disciplineId))
    .orderBy(asc(disciplineTypeSerie.ordre))
    .all();

  return {
    id: ligne.id,
    nom: ligne.nom,
    typesSerie: enchainement.map((e) => ({
      ordre: e.ordre,
      typeSerie: versTypeSerieDomaine(e.typeSerie),
      phase: versPhase(e.phaseNom, e.phaseOrdre),
      apparieSuivante: e.apparieSuivante,
    })),
  };
}

/** Deux colonnes dénormalisées ⇒ une phase, ou rien si la série n'est pas découpée. */
export function versPhase(nom: string | null, ordre: number | null): Phase | null {
  return nom === null || ordre === null ? null : { nom, ordre };
}

/**
 * Traduit un découpage exprimé en tranches (`[{ nom, nbSeries }]`) en une phase par série.
 * Le contrat garantit déjà que les tranches couvrent l'enchaînement en entier.
 */
export function phasesParSerie(
  nbSeries: number,
  phases: readonly PhaseCreation[] | undefined,
): Array<Phase | null> {
  const resultat: Array<Phase | null> = Array.from({ length: nbSeries }, () => null);
  if (!phases || phases.length === 0) return resultat;

  let index = 0;
  phases.forEach((phase, rang) => {
    for (let i = 0; i < phase.nbSeries && index < nbSeries; i += 1, index += 1) {
      resultat[index] = { nom: phase.nom, ordre: rang + 1 };
    }
  });
  return resultat;
}
