import journal from '../../../noyau/drizzle/meta/_journal.json';

/**
 * Migrations du noyau, embarquées dans le bundle.
 *
 * L'application autonome crée sa base dans le navigateur : elle a besoin des mêmes migrations que
 * le Pi, et il n'est pas question d'en tenir une seconde copie. Les fichiers sont donc lus depuis
 * `packages/noyau/drizzle` et inlinés à la construction.
 */

const fichiers = import.meta.glob('../../../noyau/drizzle/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

export interface Migration {
  tag: string;
  /** Instructions SQL, découpées sur les marqueurs posés par Drizzle Kit. */
  instructions: string[];
}

/**
 * Migrations dans l'ordre du journal — et non dans celui du système de fichiers.
 *
 * Le journal fait autorité : c'est lui que Drizzle Kit tient à jour. Un fichier absent est une
 * erreur bruyante, jamais un silence : une base à moitié migrée est pire qu'une base absente.
 */
export function migrations(): Migration[] {
  return journal.entries
    .slice()
    .sort((a, b) => a.idx - b.idx)
    .map((entree) => {
      const cle = Object.keys(fichiers).find((chemin) => chemin.endsWith(`/${entree.tag}.sql`));
      if (!cle) {
        throw new Error(
          `Migration « ${entree.tag} » annoncée par le journal mais absente du bundle.`,
        );
      }
      return {
        tag: entree.tag,
        instructions: (fichiers[cle] ?? '')
          .split('--> statement-breakpoint')
          .map((i) => i.trim())
          .filter((i) => i.length > 0),
      };
    });
}
