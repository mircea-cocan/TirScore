import type {
  BilanImport,
  DisciplineDocument,
  DocumentDisciplines,
  DocumentStands,
  DocumentTireurs,
  ModeImport,
  RapportImportDisciplines,
  RapportImportStands,
  RapportImportTireurs,
} from '@tirscore/shared';
import { VERSION_DOCUMENT, bilanVide } from '@tirscore/shared';
import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { Db, Transaction } from '../db/types.js';
import {
  club,
  discipline,
  disciplineTypeSerie,
  engagement,
  poste,
  stand,
  tireur,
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

      return disciplineDocumentDe(d.nom, enchainement, (id) => parId.get(id)?.nom ?? '');
    }),
  };
}

/**
 * Sérialise une discipline pour un document d'échange.
 *
 * **Point de passage unique**, appelé aussi bien par l'export des disciplines que par celui d'une
 * compétition. Les deux avaient leur propre version, et elles ont divergé : l'archive de
 * compétition n'a jamais emporté les appariements, si bien qu'exporter puis réimporter une saison
 * effaçait silencieusement « saisie avec la suivante ». Le document restait valide — les deux
 * champs sont optionnels — donc rien ne le signalait.
 *
 * L'enchaînement doit arriver **trié par `ordre`** : les positions annoncées dans `phases` et
 * `appariements` s'y réfèrent.
 */
export function disciplineDocumentDe(
  nom: string,
  enchainement: Array<{
    typeSerieId: number;
    ordre: number;
    phaseNom: string | null;
    apparieSuivante: boolean;
  }>,
  nomDuType: (typeSerieId: number) => string,
): DisciplineDocument {
  return {
    nom,
    typesSerie: enchainement.map((e) => nomDuType(e.typeSerieId)),
    // Champs omis plutôt que vides : un document produit par une instance qui n'utilise ni phases
    // ni appariements reste identique à ce qu'il était avant leur existence.
    ...(enchainement.some((e) => e.phaseNom !== null) ? { phases: tranchesDe(enchainement) } : {}),
    ...(enchainement.some((e) => e.apparieSuivante)
      ? { appariements: enchainement.filter((e) => e.apparieSuivante).map((e) => e.ordre) }
      : {}),
  };
}

/** Recompose les tranches (`nom`, `nbSeries`) depuis les phases portées série par série. */
export function tranchesDe(enchainement: Array<{ phaseNom: string | null }>) {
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

  exigerClesUniques(
    document.typesSerie.map((t) => t.nom),
    'Types de série',
  );
  exigerClesUniques(
    document.disciplines.map((d) => d.nom),
    'Disciplines',
  );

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
      const apparies = new Set(entree.appariements ?? []);
      tx.insert(disciplineTypeSerie)
        .values(
          entree.typesSerie.map((nom, index) => ({
            disciplineId: id,
            typeSerieId: parNom.get(nom)!,
            ordre: index + 1,
            phaseNom: decoupage[index]?.nom ?? null,
            phaseOrdre: decoupage[index]?.ordre ?? null,
            apparieSuivante: apparies.has(index + 1),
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

  exigerClesUniques(
    document.stands.map((s) => s.nom),
    'Stands',
  );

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

export function classer(bilan: BilanImport, nom: string, existe: boolean, mode: ModeImport): void {
  if (!existe) bilan.crees.push(nom);
  else if (mode === 'remplacer') bilan.misAJour.push(nom);
  else bilan.ignores.push(nom);
}

/**
 * Refuse un document qui se contredit lui-même.
 * Sans ce garde-fou, deux entrées de même clé produiraient soit deux lignes jumelles, soit une
 * violation d'unicité surgissant au milieu de l'écriture.
 */
export function exigerClesUniques(cles: readonly string[], quoi: string): void {
  const vues = new Set<string>();
  const doublons = new Set<string>();
  for (const cle of cles) {
    if (vues.has(cle)) doublons.add(cle);
    vues.add(cle);
  }
  if (doublons.size > 0) {
    throw requeteInvalide(`${quoi} en double dans le document : ${[...doublons].join(', ')}`, {
      doublons: [...doublons],
    });
  }
}

// ---------------------------------------------------------------------------
// Tireurs et clubs
// ---------------------------------------------------------------------------

export function exporterTireurs(db: Db): DocumentTireurs {
  const clubs = db.select().from(club).orderBy(asc(club.nom)).all();
  const parId = new Map(clubs.map((c) => [c.id, c.nom]));

  return {
    format: 'tirscore.tireurs',
    version: VERSION_DOCUMENT,
    exporteLe: new Date().toISOString(),
    clubs: clubs.map((c) => ({ nom: c.nom, affiliation: c.affiliation })),
    tireurs: db
      .select()
      .from(tireur)
      .orderBy(asc(tireur.nom), asc(tireur.prenom))
      .all()
      .map((t) => ({
        licence: t.licence,
        nom: t.nom,
        prenom: t.prenom,
        sexe: t.sexe,
        anneeNaissance: t.anneeNaissance,
        club: parId.get(t.clubId) ?? '',
      })),
  };
}

export function importerTireurs(
  db: Db,
  document: DocumentTireurs,
  mode: ModeImport,
  apercu: boolean,
): RapportImportTireurs {
  const rapport: RapportImportTireurs = {
    apercu,
    mode,
    clubs: bilanVide(),
    tireurs: bilanVide(),
  };

  exigerClesUniques(
    document.clubs.map((c) => c.nom),
    'Clubs',
  );
  exigerClesUniques(
    document.tireurs.map((t) => t.licence),
    'Licences',
  );

  // Un tireur ne peut être rattaché qu'à un club connu — de la base ou du document.
  const connus = new Set([
    ...db
      .select({ nom: club.nom })
      .from(club)
      .all()
      .map((c) => c.nom),
    ...document.clubs.map((c) => c.nom),
  ]);
  const manquants = [...new Set(document.tireurs.map((t) => t.club).filter((n) => !connus.has(n)))];
  if (manquants.length > 0) {
    throw requeteInvalide(`Clubs absents du document et de la base : ${manquants.join(', ')}`, {
      manquants,
    });
  }

  db.transaction((tx) => {
    for (const entree of document.clubs) {
      const existant = tx.select().from(club).where(eq(club.nom, entree.nom)).get();
      classer(rapport.clubs, entree.nom, existant !== undefined, mode);

      if (apercu) continue;
      if (!existant) tx.insert(club).values(entree).run();
      else if (mode === 'remplacer') {
        /*
         * Une affiliation connue ne se perd pas faute d'être redite. « Un import n'efface rien »
         * vaut aussi pour un champ : le CSV des licenciés n'a pas de colonne d'affiliation, et
         * réimporter la liste d'un club viderait sinon le numéro de tous les clubs cités.
         * Corollaire assumé : une affiliation ne s'efface pas par import, seulement à l'écran.
         */
        tx.update(club)
          .set({ ...entree, affiliation: entree.affiliation ?? existant.affiliation })
          .where(eq(club.id, existant.id))
          .run();
      }
    }

    const parNom = apercu
      ? new Map<string, number>()
      : new Map(
          tx
            .select({ id: club.id, nom: club.nom })
            .from(club)
            .all()
            .map((c) => [c.nom, c.id]),
        );

    for (const entree of document.tireurs) {
      const existant = tx.select().from(tireur).where(eq(tireur.licence, entree.licence)).get();
      classer(
        rapport.tireurs,
        `${entree.licence} — ${entree.nom} ${entree.prenom}`,
        existant !== undefined,
        mode,
      );

      if (apercu) continue;
      const valeurs = {
        licence: entree.licence,
        nom: entree.nom,
        prenom: entree.prenom,
        sexe: entree.sexe,
        anneeNaissance: entree.anneeNaissance,
        clubId: parNom.get(entree.club)!,
      };

      if (!existant) tx.insert(tireur).values(valeurs).run();
      else if (mode === 'remplacer') {
        tx.update(tireur).set(valeurs).where(eq(tireur.id, existant.id)).run();
      }
    }
  });

  return rapport;
}
