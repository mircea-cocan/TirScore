import { club, competition, tireur } from '@tirscore/noyau';
import { classementConfigSchema } from '@tirscore/shared';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { appliquerMigrationsLocales, ouvrirBaseLocale } from './base.js';

/**
 * La base locale doit être *la même* que celle du Pi, pas une approximation : mêmes migrations,
 * mêmes clés étrangères en cascade, mêmes index uniques partiels. Ce sont les trois propriétés sur
 * lesquelles reposent des invariants du domaine, et que le navigateur pourrait silencieusement ne
 * pas offrir.
 */

let SQL: SqlJsStatic;

beforeAll(async () => {
  SQL = await initSqlJs();
});

const nomsDeTables = (base: Awaited<ReturnType<typeof ouvrirBaseLocale>>) =>
  base.sqlite
    .exec("select name from sqlite_master where type = 'table' order by name")
    .flatMap((r) => r.values.map((ligne) => String(ligne[0])));

describe('base locale (SQLite WebAssembly)', () => {
  it('crée le schéma complet du noyau', async () => {
    const base = await ouvrirBaseLocale({ sqlJs: SQL });

    expect(nomsDeTables(base)).toEqual(
      expect.arrayContaining([
        'club',
        'competition',
        'coup',
        'discipline',
        'discipline_type_serie',
        'engagement',
        'match',
        'match_discipline',
        'poste',
        'serie',
        'stand',
        'tireur',
        'type_serie',
      ]),
    );

    base.fermer();
  });

  it('applique la dernière migration : le millésime a remplacé la date de naissance', async () => {
    const base = await ouvrirBaseLocale({ sqlJs: SQL });

    const colonnes = base.sqlite
      .exec('pragma table_info(tireur)')
      .flatMap((r) => r.values.map((ligne) => String(ligne[1])));

    expect(colonnes).toContain('annee_naissance');
    expect(colonnes).not.toContain('date_naissance');

    // 0006 : les séries appariées.
    const colonnesEnchainement = base.sqlite
      .exec('pragma table_info(discipline_type_serie)')
      .flatMap((r) => r.values.map((ligne) => String(ligne[1])));
    expect(colonnesEnchainement).toContain('apparie_suivante');

    base.fermer();
  });

  it('ne rejoue pas les migrations sur une base rouverte', async () => {
    const neuve = await ouvrirBaseLocale({ sqlJs: SQL });
    const octets = neuve.exporter();
    neuve.fermer();

    // Rouvrir une base déjà migrée ne doit rien réappliquer : rejouer `0001` ou `0005`, qui
    // reconstruisent des tables, détruirait les données.
    const rouverte = new SQL.Database(octets);
    expect(appliquerMigrationsLocales(rouverte)).toEqual([]);
    rouverte.close();
  });

  it('conserve les données au travers d’un export/import d’octets', async () => {
    const avant = await ouvrirBaseLocale({ sqlJs: SQL });
    avant.db.insert(club).values({ nom: 'Le Stand du Coin' }).run();
    const octets = avant.exporter();
    avant.fermer();

    const apres = await ouvrirBaseLocale({ sqlJs: SQL, donnees: octets });
    expect(
      apres.db
        .select()
        .from(club)
        .all()
        .map((c) => c.nom),
    ).toEqual(['Le Stand du Coin']);
    apres.fermer();
  });

  it('propage la suppression en cascade — les clés étrangères sont bien actives', async () => {
    const base = await ouvrirBaseLocale({ sqlJs: SQL });

    const c = base.db.insert(club).values({ nom: 'Club A' }).returning().get();
    base.db
      .insert(tireur)
      .values({
        licence: '1234567',
        nom: 'Durand',
        prenom: 'Claude',
        sexe: 'F',
        anneeNaissance: 1990,
        clubId: c.id,
      })
      .run();

    base.db.delete(club).run();

    // Sans `PRAGMA foreign_keys = ON`, le tireur survivrait à son club : c'est précisément le piège
    // que SQLite tend, la contrainte n'étant pas appliquée par défaut.
    expect(base.db.select().from(tireur).all()).toEqual([]);

    base.fermer();
  });

  it('fait respecter « une seule compétition active » par l’index unique partiel', async () => {
    const base = await ouvrirBaseLocale({ sqlJs: SQL });

    const config = classementConfigSchema.parse({
      axes: ['sexe'],
      agregation: { n: 3, operation: 'moyenne' },
    });

    base.db
      .insert(competition)
      .values({
        nom: 'Saison 2026',
        type: 'interne',
        annee: 2026,
        active: true,
        classementConfig: config,
      })
      .run();

    expect(() =>
      base.db
        .insert(competition)
        .values({
          nom: 'Interclub 2026',
          type: 'interclub',
          annee: 2026,
          active: true,
          classementConfig: config,
        })
        .run(),
    ).toThrow(/UNIQUE constraint failed/);

    // Deux compétitions inactives ne se gênent pas : l'index ne porte que sur `active = 1`.
    base.db
      .insert(competition)
      .values({
        nom: 'Interclub 2026',
        type: 'interclub',
        annee: 2026,
        active: false,
        classementConfig: config,
      })
      .run();
    expect(base.db.select().from(competition).all()).toHaveLength(2);

    base.fermer();
  });
});
