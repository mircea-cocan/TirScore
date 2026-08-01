import type {
  BilanImport,
  DocumentDisciplines,
  DocumentStands,
  ModeImport,
  RapportImportDisciplines,
  RapportImportStands,
} from '@tirscore/shared';
import { VERSION_DOCUMENT, bilanVide } from '@tirscore/shared';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import {
  discipline,
  disciplineTypeSerie,
  engagement,
  poste,
  stand,
  typeSerie,
} from '../db/schema.js';
import { phasesParSerie } from './disciplines.js';
import { requeteInvalide } from './erreurs.js';

/**
 * Échange de configuration par fichier JSON.
 *
 * Deux règles gouvernent tout ce module :
 *
 * - **Référence par nom.** Les identifiants d'une instance n'ont aucun sens dans une autre ; un
 *   document se relit donc sur n'importe quelle base.
 * - **Rien n'est supprimé.** Un import ajoute ou met à jour, jamais ne retire. Effacer reste un
 *   geste explicite, avec son écran de confirmation et son décompte.
 */

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export function exporterDisciplines(db: Db): DocumentDisciplines {
  const types = db.select().from(typeSerie).orderBy(asc(typeSerie.nom)).all();
  const parId = new Map(types.map((t) => [t.id, t]));

  const disciplines = db.select().from(discipline).orderBy(asc(discipline.nom)).all();

  return {
    format: 'tirscore.disciplines',
    version: VERSION_DOCUMENT,
    exporteLe: new Date().toISOString(),
    typesSerie: types.map((t) => ({
      nom: t.nom,
      familleScore: t.familleScore,
      cible: t.cible,
      nbCoups: t.nbCoups,
      nbCoupsRetenus: t.nbCoupsRetenus,
      scoringConfig: t.scoringConfig,
    })),
    disciplines: disciplines.map((d) => {
      const enchainement = db
        .select()
        .from(disciplineTypeSerie)
        .where(eq(disciplineTypeSerie.disciplineId, d.id))
        .orderBy(asc(disciplineTypeSerie.ordre))
        .all();

      return {
        nom: d.nom,
        typesSerie: enchainement.map((e) => parId.get(e.typeSerieId)?.nom ?? ''),
        ...(enchainement.some((e) => e.phaseNom !== null)
          ? { phases: tranchesDe(enchainement) }
          : {}),
      };
    }),
  };
}

/** Recompose les tranches (`nom`, `nbSeries`) depuis les phases portées série par série. */
function tranchesDe(enchainement: Array<{ phaseNom: string | null }>) {
  const tranches: Array<{ nom: string; nbSeries: number }> = [];
  for (const ligne of enchainement) {
    if (ligne.phaseNom === null) continue;
    const derniere = tranches.at(-1);
    if (derniere && derniere.nom === ligne.phaseNom) derniere.nbSeries += 1;
    else tranches.push({ nom: ligne.phaseNom, nbSeries: 1 });
  }
  return tranches;
}

export function exporterStands(db: Db): DocumentStands {
  const stands = db.select().from(stand).orderBy(asc(stand.distance), asc(stand.nom)).all();

  return {
    format: 'tirscore.stands',
    version: VERSION_DOCUMENT,
    exporteLe: new Date().toISOString(),
    stands: stands.map((s) => ({
      nom: s.nom,
      distance: s.distance,
      nbPostes: db.select({ id: poste.id }).from(poste).where(eq(poste.standId, s.id)).all().length,
    })),
  };
}

// ---------------------------------------------------------------------------
// Import des disciplines
// ---------------------------------------------------------------------------

export function importerDisciplines(
  db: Db,
  document: DocumentDisciplines,
  mode: ModeImport,
  apercu: boolean,
): RapportImportDisciplines {
  const rapport: RapportImportDisciplines = {
    apercu,
    mode,
    typesSerie: bilanVide(),
    disciplines: bilanVide(),
  };

  // Une discipline ne peut référencer qu'un type de série connu — de la base ou du document.
  const connus = new Set([
    ...db
      .select({ nom: typeSerie.nom })
      .from(typeSerie)
      .all()
      .map((t) => t.nom),
    ...document.typesSerie.map((t) => t.nom),
  ]);
  const manquants = [
    ...new Set(document.disciplines.flatMap((d) => d.typesSerie).filter((n) => !connus.has(n))),
  ];
  if (manquants.length > 0) {
    throw requeteInvalide(
      `Types de série absents du document et de la base : ${manquants.join(', ')}`,
      { manquants },
    );
  }

  db.transaction((tx) => {
    for (const entree of document.typesSerie) {
      const existant = tx.select().from(typeSerie).where(eq(typeSerie.nom, entree.nom)).get();
      classer(rapport.typesSerie, entree.nom, existant !== undefined, mode);

      if (apercu) continue;
      if (!existant) tx.insert(typeSerie).values(entree).run();
      else if (mode === 'remplacer') {
        tx.update(typeSerie).set(entree).where(eq(typeSerie.id, existant.id)).run();
      }
    }

    // Les types du document viennent d'être écrits : la résolution par nom les trouve.
    const parNom = apercu
      ? new Map<string, number>()
      : new Map(
          tx
            .select({ id: typeSerie.id, nom: typeSerie.nom })
            .from(typeSerie)
            .all()
            .map((t) => [t.nom, t.id]),
        );

    for (const entree of document.disciplines) {
      const existant = tx.select().from(discipline).where(eq(discipline.nom, entree.nom)).get();
      classer(rapport.disciplines, entree.nom, existant !== undefined, mode);

      if (apercu) continue;
      if (existant && mode === 'ajouter') continue;

      const id =
        existant?.id ?? tx.insert(discipline).values({ nom: entree.nom }).returning().get().id;
      if (existant) {
        tx.delete(disciplineTypeSerie).where(eq(disciplineTypeSerie.disciplineId, id)).run();
      }

      const decoupage = phasesParSerie(entree.typesSerie.length, entree.phases);
      tx.insert(disciplineTypeSerie)
        .values(
          entree.typesSerie.map((nom, index) => ({
            disciplineId: id,
            typeSerieId: parNom.get(nom)!,
            ordre: index + 1,
            phaseNom: decoupage[index]?.nom ?? null,
            phaseOrdre: decoupage[index]?.ordre ?? null,
          })),
        )
        .run();
    }
  });

  return rapport;
}

// ---------------------------------------------------------------------------
// Import des stands
// ---------------------------------------------------------------------------

export function importerStands(
  db: Db,
  document: DocumentStands,
  mode: ModeImport,
  apercu: boolean,
): RapportImportStands {
  const rapport: RapportImportStands = {
    apercu,
    mode,
    stands: bilanVide(),
    postesSupprimes: 0,
    engagementsSupprimes: 0,
  };

  db.transaction((tx) => {
    for (const entree of document.stands) {
      const existant = tx.select().from(stand).where(eq(stand.nom, entree.nom)).get();
      classer(rapport.stands, entree.nom, existant !== undefined, mode);

      if (existant && mode === 'ajouter') continue;

      if (existant) {
        // Réduire un stand supprime des postes — et, par cascade, les engagements qui les
        // occupaient. On l'annonce avant d'écrire quoi que ce soit.
        const enTrop = tx
          .select({ id: poste.id })
          .from(poste)
          .where(and(eq(poste.standId, existant.id), gt(poste.numero, entree.nbPostes)))
          .all();

        if (enTrop.length > 0) {
          rapport.postesSupprimes += enTrop.length;
          rapport.engagementsSupprimes += tx
            .select({ id: engagement.id })
            .from(engagement)
            .where(
              inArray(
                engagement.posteId,
                enTrop.map((p) => p.id),
              ),
            )
            .all().length;
        }

        if (apercu) continue;
        tx.update(stand)
          .set({ nom: entree.nom, distance: entree.distance })
          .where(eq(stand.id, existant.id))
          .run();
        redimensionner(tx, existant.id, entree.nbPostes);
        continue;
      }

      if (apercu) continue;
      const cree = tx
        .insert(stand)
        .values({ nom: entree.nom, distance: entree.distance })
        .returning()
        .get();
      redimensionner(tx, cree.id, entree.nbPostes);
    }
  });

  return rapport;
}

type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Aligne les postes d'un stand sur `nbPostes`, en préservant l'identité de ceux conservés. */
function redimensionner(tx: Transaction, standId: number, nbPostes: number): void {
  const existants = tx
    .select()
    .from(poste)
    .where(eq(poste.standId, standId))
    .orderBy(asc(poste.numero))
    .all();

  tx.delete(poste)
    .where(and(eq(poste.standId, standId), gt(poste.numero, nbPostes)))
    .run();

  const manquants = Array.from({ length: nbPostes }, (_, i) => i + 1).filter(
    (numero) => !existants.some((p) => p.numero === numero),
  );
  if (manquants.length > 0) {
    tx.insert(poste)
      .values(manquants.map((numero) => ({ standId, numero })))
      .run();
  }
}

function classer(bilan: BilanImport, nom: string, existe: boolean, mode: ModeImport): void {
  if (!existe) bilan.crees.push(nom);
  else if (mode === 'remplacer') bilan.misAJour.push(nom);
  else bilan.ignores.push(nom);
}
