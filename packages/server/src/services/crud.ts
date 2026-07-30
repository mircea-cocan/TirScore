import { eq, type SQL } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { Db } from '../db/client.js';
import { introuvable, requeteInvalide } from './erreurs.js';

/**
 * Opérations d'écriture communes à toutes les entités du référentiel.
 *
 * Modifier et supprimer se ressemblent d'une table à l'autre ; seules les cohérences métier
 * diffèrent, et celles-là restent dans les services dédiés.
 */

interface TableAvecId extends SQLiteTable {
  id: SQLiteColumn;
}

/** Applique une modification partielle et renvoie la ligne à jour. */
export function modifier<T extends TableAvecId>(
  db: Db,
  table: T,
  id: number,
  valeurs: Partial<T['$inferInsert']>,
  libelle: string,
): T['$inferSelect'] {
  // Les champs absents du corps de la requête ne doivent pas écraser les valeurs existantes.
  const champs = Object.fromEntries(
    Object.entries(valeurs).filter(([, v]) => v !== undefined),
  ) as Partial<T['$inferInsert']>;
  if (Object.keys(champs).length === 0) {
    throw requeteInvalide('Aucun champ à modifier');
  }

  const ligne = db
    .update(table)
    .set(champs)
    .where(eq(table.id, id) as SQL)
    .returning()
    .get();
  if (!ligne) throw introuvable(libelle, id);
  return ligne;
}

/**
 * Supprime une ligne. La cascade du schéma emporte tout ce qui en dépend — y compris des coups
 * déjà saisis : c'est à l'appelant d'avoir fait confirmer.
 */
export function supprimer<T extends TableAvecId>(
  db: Db,
  table: T,
  id: number,
  libelle: string,
): void {
  const ligne = db
    .delete(table)
    .where(eq(table.id, id) as SQL)
    .returning()
    .get();
  if (!ligne) throw introuvable(libelle, id);
}

/** Vérifie l'existence d'une ligne, sinon lève un 404. */
export function exigerExistence<T extends TableAvecId>(
  db: Db,
  table: T,
  id: number,
  libelle: string,
): T['$inferSelect'] {
  const ligne = db
    .select()
    .from(table)
    .where(eq(table.id, id) as SQL)
    .get();
  if (!ligne) throw introuvable(libelle, id);
  return ligne;
}
