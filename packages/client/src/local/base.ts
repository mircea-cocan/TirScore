import { type Db, schema } from '@tirscore/noyau';
import { drizzle } from 'drizzle-orm/sql-js';
import type { Database as BaseSqlJs, SqlJsStatic } from 'sql.js';
import { migrations } from './migrations.js';

/**
 * Base SQLite locale, en WebAssembly (§4.3 de la conception de l'application autonome).
 *
 * C'est la même base que sur le Pi : même schéma, mêmes migrations, mêmes index uniques partiels.
 * Seul le pilote change — `sql.js` au lieu de `better-sqlite3` — et il est synchrone lui aussi,
 * ce qui laisse les services du noyau intacts.
 */

export interface BaseLocale {
  /** Connexion brute : sert à l'export d'octets et aux pragmas. */
  sqlite: BaseSqlJs;
  db: Db;
  /** Image de la base, à confier à la persistance. */
  exporter(): Uint8Array;
  fermer(): void;
}

export interface OptionsBaseLocale {
  /** Base existante à rouvrir ; absente ⇒ base neuve. */
  donnees?: Uint8Array | undefined;
  /** Injection du moteur, pour les tests : évite d'aller chercher le `.wasm` par le réseau. */
  sqlJs?: SqlJsStatic | undefined;
}

/** Charge le moteur WebAssembly. Le `.wasm` est précaché par le service worker (§7). */
async function moteurParDefaut(): Promise<SqlJsStatic> {
  const [{ default: initSqlJs }, { urlWasm }] = await Promise.all([
    import('sql.js'),
    import('./wasm.js'),
  ]);
  return initSqlJs({ locateFile: () => urlWasm });
}

export async function ouvrirBaseLocale(options: OptionsBaseLocale = {}): Promise<BaseLocale> {
  const SQL = options.sqlJs ?? (await moteurParDefaut());
  const sqlite = new SQL.Database(options.donnees ?? undefined);

  appliquerMigrationsLocales(sqlite);

  // Après les migrations : celles qui reconstruisent une table basculent le pragma elles-mêmes
  // (`0001`, `0005`) et le laissent à ON. On le repose ici pour que ce soit vrai sans dépendre
  // d'elles — sans lui, la suppression en cascade ne se propage pas.
  sqlite.run('PRAGMA foreign_keys = ON;');

  return {
    sqlite,
    db: drizzle(sqlite, { schema }),
    exporter: () => sqlite.export(),
    fermer: () => sqlite.close(),
  };
}

/**
 * Applique les migrations manquantes, dans l'ordre du journal.
 *
 * Idempotent : chaque migration appliquée est inscrite dans `__migrations_locales`, de sorte qu'une
 * base rechargée depuis la persistance ne les rejoue pas.
 */
export function appliquerMigrationsLocales(sqlite: BaseSqlJs): string[] {
  sqlite.run(
    `create table if not exists __migrations_locales (
       tag text primary key not null,
       applique_le integer not null
     );`,
  );

  const deja = new Set(
    sqlite
      .exec('select tag from __migrations_locales')
      .flatMap((resultat) => resultat.values.map((ligne) => String(ligne[0]))),
  );

  const appliquees: string[] = [];
  for (const migration of migrations()) {
    if (deja.has(migration.tag)) continue;

    for (const instruction of migration.instructions) {
      sqlite.run(instruction);
    }
    sqlite.run('insert into __migrations_locales (tag, applique_le) values (?, ?)', [
      migration.tag,
      Date.now(),
    ]);
    appliquees.push(migration.tag);
  }
  return appliquees;
}
