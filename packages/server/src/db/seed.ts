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
  // Découpée en deux phases de trois séries : c'est le cas de figure du §9 — « précision » puis
  // « vitesse » — et ce qui donne des sous-totaux à la saisie comme au classement du match.
  const issf10m = db.insert(discipline).values({ nom: 'ISSF 10 m — 60 coups' }).returning().get();
  db.insert(disciplineTypeSerie)
    .values(
      Array.from({ length: 6 }, (_, i) => ({
        disciplineId: issf10m.id,
        typeSerieId: typeIssf.id,
        ordre: i + 1,
        phaseNom: i < 3 ? 'Première mi-temps' : 'Seconde mi-temps',
        phaseOrdre: i < 3 ? 1 : 2,
      })),
    )
    .run();

  // Volontairement sans phases : le reste de l'application doit s'en accommoder.
  const tar830 = db.insert(discipline).values({ nom: 'TAR 830' }).returning().get();
  db.insert(disciplineTypeSerie)
    .values([{ disciplineId: tar830.id, typeSerieId: typeTar.id, ordre: 1 }])
    .run();

  // --- Compétitions ------------------------------------------------------
  // Les dates sont relatives au jour où le seed tourne : le tableau de bord montre alors un match
  // en cours, ce qu'une date figée ne permettrait pas.
  const aujourdhui = new Date();
  const annee = aujourdhui.getFullYear();
  const interne = db
    .insert(competition)
    .values({
      nom: `Championnat interne ${annee}`,
      type: 'interne',
      annee,
      active: true,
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
      nom: `Interclub TAR ${annee}`,
      type: 'interclub',
      annee,
      // Interclub : meilleur match, catégories sexe × âge.
      classementConfig: classementConfigSchema.parse({
        axes: ['sexe', 'age'],
        agregation: { n: 1, operation: 'meilleur' },
      }),
    })
    .run();

  // --- Trois matchs internes, avec engagements et scores ------------------
  // Les deux premiers sont passés, le troisième se tire aujourd'hui à 9 h : c'est celui que le
  // tableau de bord retiendra comme match actif du stand 10 mètres.
  const moments = [
    momentA(aujourdhui, -60, 9),
    momentA(aujourdhui, -30, 9),
    // À l'heure ronde en cours : le match a forcément commencé, quelle que soit l'heure à laquelle
    // le seed tourne. Une heure fixe le rendrait « à venir » un matin et « passé » un soir.
    momentA(aujourdhui, 0, aujourdhui.getHours()),
  ];
  const matchs = moments.map((moment) => {
    const ligne = db
      .insert(match)
      .values({ competitionId: interne.id, standId: stand10m.id, moment, libelleCreneau: 'Matin' })
      .returning()
      .get();
    db.insert(matchDiscipline).values({ matchId: ligne.id, disciplineId: issf10m.id }).run();
    return ligne;
  });

  // Un match encore à venir sur le stand 50 m, pour illustrer « aucun match · prochain » et
  // l'épingle qui permet de le préparer à l'avance.
  const matchTar = db
    .insert(match)
    .values({
      competitionId: interne.id,
      standId: stand50m.id,
      moment: momentA(aujourdhui, 1, 14),
      libelleCreneau: 'Après-midi',
    })
    .returning()
    .get();
  db.insert(matchDiscipline).values({ matchId: matchTar.id, disciplineId: tar830.id }).run();

  /**
   * Feuilles de match plausibles. Le troisième match est celui du jour : il est volontairement
   * incomplet pour certains tireurs, afin que le tableau de bord montre un match en cours plutôt
   * qu'un match terminé.
   */
  const feuilles: Record<string, number[][]> = {
    Ardent: [
      [96, 95, 97, 94, 96, 95],
      [97, 96, 95, 98, 96, 94],
      [95, 94, 96, 95, 97, 96],
    ],
    Berger: [
      [92, 93, 91, 94, 92, 93],
      [94, 92, 95, 93, 94, 92],
      [93, 94, 92, 95], // en cours : quatre séries sur six
    ],
    Cordier: [
      [88, 90, 89, 87, 91, 88],
      [90, 91, 89, 92, 90, 88],
      [91, 89, 92], // en cours : trois séries sur six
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

  // Estève tire le match du jour, avec une série entamée : le tableau de bord affiche alors un
  // total partiel, cas que six séries pleines ne montreraient jamais.
  const esteve = tireurs.find((t) => t.nom === 'Estève')!;
  const engagementEsteve = creerEngagement(db, matchs[2]!.id, {
    tireurId: esteve.id,
    disciplineId: issf10m.id,
    posteId: postes10m[4]!.id,
    relais: null,
  });
  soumettreSerie(db, engagementEsteve, 1, { valeurs: coupsPourTotal(94), temps: null });
  soumettreSerie(db, engagementEsteve, 2, { valeurs: coupsPourTotal(93), temps: null });
  soumettreSerie(db, engagementEsteve, 3, {
    valeurs: [10, 9, 10, 9, null, null, null, null, null, null],
    temps: null,
  });
}

/** Horodatage `YYYY-MM-DDTHH:mm` à `decalageJours` du jour donné, à l'heure voulue. */
function momentA(reference: Date, decalageJours: number, heure: number): string {
  const date = new Date(reference);
  date.setDate(date.getDate() + decalageJours);
  const deuxChiffres = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${deuxChiffres(date.getMonth() + 1)}-${deuxChiffres(date.getDate())}` +
    `T${deuxChiffres(heure)}:00`
  );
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
