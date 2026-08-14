import { enregistrer } from './persistance.js';
import type { SessionLocale } from './session.js';

/**
 * Sauvegarde de l'appareil : la base locale sous forme de fichier `.sqlite`.
 *
 * Le document `tirscore.competition` transfère les *résultats* ; ceci transfère l'*appareil*. Les
 * deux sont utiles, et pour des raisons différentes : le premier va au club, le second protège de
 * ce qui n'a rien à voir avec le tir — un cache vidé, un téléphone noyé, une désinstallation.
 *
 * C'est le geste à faire à chaque pause d'un match tenu hors ligne.
 */

function nomDeFichier(): string {
  const horodatage = new Date().toISOString().slice(0, 16).replace(':', 'h');
  return `tirscore-appareil-${horodatage}.sqlite`;
}

/** Enregistre d'abord, exporte ensuite : sans quoi la sauvegarde manquerait les derniers coups. */
export async function telechargerSauvegarde(session: SessionLocale): Promise<void> {
  await session.enregistrerMaintenant();

  const octets = session.base.exporter();
  const url = URL.createObjectURL(
    new Blob([octets as BlobPart], { type: 'application/vnd.sqlite3' }),
  );
  const lien = document.createElement('a');
  lien.href = url;
  lien.download = nomDeFichier();
  lien.click();
  URL.revokeObjectURL(url);
}

/**
 * Restaure une sauvegarde.
 *
 * Le fichier est **ouvert avant d'être adopté** : une sauvegarde tronquée ou étrangère ne doit pas
 * remplacer une base saine. Et comme l'enregistrement fait tourner les deux emplacements, la base
 * remplacée reste disponible comme filet.
 */
export async function restaurerSauvegarde(fichier: File): Promise<void> {
  const octets = new Uint8Array(await fichier.arrayBuffer());

  // Import dynamique, comme dans `base.ts` : un import statique ici suffirait à ramener tout le
  // moteur SQLite dans le bundle principal, y compris pour le mode club qui n'en fait rien.
  const { default: initSqlJs } = await import('sql.js');
  const SQL = await initSqlJs();
  let sonde;
  try {
    sonde = new SQL.Database(octets);
    const tables = sonde
      .exec("select name from sqlite_master where type = 'table' and name = 'engagement'")
      .flatMap((r) => r.values);
    if (tables.length === 0) {
      throw new Error('Ce fichier est une base SQLite, mais ce n’est pas une base TirScore.');
    }
  } catch (erreur) {
    throw new Error(
      erreur instanceof Error && erreur.message.startsWith('Ce fichier')
        ? erreur.message
        : 'Fichier illisible : ce n’est pas une sauvegarde TirScore.',
    );
  } finally {
    sonde?.close();
  }

  await enregistrer(octets);
}
