import { TYPES_SERIE_STANDARDS, classementConfigSchema } from '@tirscore/shared';
import { pathToFileURL } from 'node:url';
import { env } from '../env.js';
import { creerEngagement, soumettreSerie } from '../services/engagements.js';
import { ouvrirBase, type Db } from './client.js';
import { appliquerMigrations } from './migrate.js';
import {
  club,
  competition,
  discipline,
  disciplineTypeSerie,
  match,
  matchDiscipline,
  poste,
  stand,
  tireur,
  typeSerie,
} from './schema.js';

/**
 * Jeu de données de démonstration : un club, deux compétitions (interne et interclub), un stand
 * de 10 postes, le catalogue des types de série et quelques scores saisis.
 *
 * Sert à travailler l'interface et à vérifier la chaîne complète sans attendre un vrai match.
 * N'écrase rien : à lancer sur une base vide (`npm run db:seed`).
 */

export function semer(db: Db): void {
  // --- Référentiel -------------------------------------------------------
  const clubLocal = db
    .insert(club)
    .values({ nom: 'Stand de tir du Val', affiliation: '01 23 456' })
    .returning()
    .get();
  const clubVoisin = db
    .insert(club)
    .values({ nom: 'Tir Sportif de la Plaine', affiliation: '01 23 789' })
    .returning()
    .get();

  const tireurs = db
    .insert(tireur)
    .values([
      {
        licence: '00112233',
        nom: 'Ardent',
        prenom: 'Camille',
        sexe: 'F',
        dateNaissance: '1992-04-18',
        clubId: clubLocal.id,
      },
      {
        licence: '00112234',
        nom: 'Berger',
        prenom: 'Michel',
        sexe: 'H',
        dateNaissance: '1968-11-02',
        clubId: clubLocal.id,
      },
      {
        licence: '00112235',
        nom: 'Cordier',
        prenom: 'Aline',
        sexe: 'F',
        dateNaissance: '2007-06-30',
        clubId: clubLocal.id,
      },
      {
        licence: '00112236',
        nom: 'Delcourt',
        prenom: 'Hugo',
        sexe: 'H',
        dateNaissance: '1985-01-25',
        clubId: clubLocal.id,
      },
      {
        licence: '00998877',
        nom: 'Estève',
        prenom: 'Paul',
        sexe: 'H',
        dateNaissance: '1974-09-09',
        clubId: clubVoisin.id,
      },
    ])
    .returning()
    .all();

  const stand10m = db
    .insert(stand)
    .values({ nom: 'Stand 10 mètres', distance: 10 })
    .returning()
    .get();
  const stand50m = db
    .insert(stand)
    .values({ nom: 'Stand 50 mètres', distance: 50 })
    .returning()
    .get();

  const postes10m = db
    .insert(poste)
    .values(Array.from({ length: 10 }, (_, i) => ({ standId: stand10m.id, numero: i + 1 })))
    .returning()
    .all();
  db.insert(poste)
    .values(Array.from({ length: 6 }, (_, i) => ({ standId: stand50m.id, numero: i + 1 })))
    .run();

  // --- Catalogue des types de série -------------------------------------
  const typesSerie = db
    .insert(typeSerie)
    .values([...TYPES_SERIE_STANDARDS])
    .returning()
    .all();
  const parNom = new Map(typesSerie.map((t) => [t.nom, t]));
  const typeIssf = parNom.get('ISSF 10 m — série de 10')!;
  const typeTar = parNom.get('TAR — 13 coups dont 10 retenus')!;

  // --- Disciplines -------------------------------------------------------
  const issf10m = db.insert(discipline).values({ nom: 'ISSF 10 m — 60 coups' }).returning().get();
  db.insert(disciplineTypeSerie)
    .values(
      // Six séries de dix, enchaînées dans l'ordre.
      Array.from({ length: 6 }, (_, i) => ({
        disciplineId: issf10m.id,
        typeSerieId: typeIssf.id,
        ordre: i + 1,
      })),
    )
    .run();

  const tar830 = db.insert(discipline).values({ nom: 'TAR 830' }).returning().get();
  db.insert(disciplineTypeSerie)
    .values([{ disciplineId: tar830.id, typeSerieId: typeTar.id, ordre: 1 }])
    .run();

  // --- Compétitions ------------------------------------------------------
  const interne = db
    .insert(competition)
    .values({
      nom: 'Championnat interne 2026',
      type: 'interne',
      annee: 2026,
      // Interne : moyenne des 3 meilleurs matchs, catégories par sexe (§4 conception).
      classementConfig: classementConfigSchema.parse({
        axes: ['sexe'],
        agregation: { n: 3, operation: 'moyenne' },
      }),
    })
    .returning()
    .get();

  db.insert(competition)
    .values({
      nom: 'Interclub TAR 2026',
      type: 'interclub',
      annee: 2026,
      // Interclub : meilleur match, catégories sexe × âge.
      classementConfig: classementConfigSchema.parse({
        axes: ['sexe', 'age'],
        agregation: { n: 1, operation: 'meilleur' },
      }),
    })
    .run();

  // --- Trois matchs internes, avec engagements et scores ------------------
  const moments = ['2026-01-18T09:00', '2026-02-15T09:00', '2026-03-15T09:00'];
  const matchs = moments.map((moment) => {
    const ligne = db
      .insert(match)
      .values({ competitionId: interne.id, standId: stand10m.id, moment, libelleCreneau: 'Matin' })
      .returning()
      .get();
    db.insert(matchDiscipline).values({ matchId: ligne.id, disciplineId: issf10m.id }).run();
    return ligne;
  });

  // Feuilles de match plausibles : une ligne de six séries par tireur et par match.
  const feuilles: Record<string, number[][]> = {
    Ardent: [
      [96, 95, 97, 94, 96, 95],
      [97, 96, 95, 98, 96, 94],
      [95, 94, 96, 95, 97, 96],
    ],
    Berger: [
      [92, 93, 91, 94, 92, 93],
      [94, 92, 95, 93, 94, 92],
      [93, 94, 92, 95, 93, 94],
    ],
    Cordier: [
      [88, 90, 89, 87, 91, 88],
      [90, 91, 89, 92, 90, 88],
      [91, 89, 92, 90, 91, 90],
    ],
    // Delcourt n'a tiré qu'un match : il restera « NC » avec un seuil de 3 (§5.5).
    Delcourt: [[97, 98, 96, 97, 99, 96]],
  };

  for (const [nom, feuillesDuTireur] of Object.entries(feuilles)) {
    const leTireur = tireurs.find((t) => t.nom === nom)!;
    const numeroPoste = tireurs.indexOf(leTireur);

    feuillesDuTireur.forEach((series, indexMatch) => {
      const engagementId = creerEngagement(db, matchs[indexMatch]!.id, {
        tireurId: leTireur.id,
        disciplineId: issf10m.id,
        posteId: postes10m[numeroPoste]!.id,
        relais: null,
      });

      series.forEach((totalVise, indexSerie) => {
        soumettreSerie(db, engagementId, indexSerie + 1, {
          valeurs: coupsPourTotal(totalVise),
          temps: null,
        });
      });
    });
  }
}

/**
 * Décompose un total de série de 10 coups en valeurs d'anneaux plausibles.
 * Purement utilitaire : le seul but est d'obtenir des feuilles cohérentes avec le total visé.
 */
function coupsPourTotal(total: number): number[] {
  const base = Math.floor(total / 10);
  const reste = total - base * 10;
  return Array.from({ length: 10 }, (_, i) => Math.min(10, base + (i < reste ? 1 : 0)));
}

// Exécution directe : `npm run db:seed`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  appliquerMigrations();
  const { sqlite, db } = ouvrirBase();
  try {
    semer(db);
    console.log(`Jeu de démonstration inséré dans ${env.DATABASE_FILE}`);
  } finally {
    sqlite.close();
  }
}
