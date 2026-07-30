import { sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.js';

/**
 * Étendue d'une suppression.
 *
 * La cascade est totale (voir `schema.ts`) : supprimer un club efface à terme des coups déjà tirés.
 * L'administration doit pouvoir annoncer précisément ce qui va disparaître avant de confirmer.
 */

export interface ImpactSuppression {
  tireurs: number;
  disciplines: number;
  matchs: number;
  engagements: number;
  /** Coups réellement saisis — les emplacements vides ne sont pas comptés. */
  coups: number;
}

export type EntiteSupprimable =
  | 'club'
  | 'tireur'
  | 'stand'
  | 'type-serie'
  | 'discipline'
  | 'competition'
  | 'match'
  | 'engagement';

const VIDE: ImpactSuppression = {
  tireurs: 0,
  disciplines: 0,
  matchs: 0,
  engagements: 0,
  coups: 0,
};

/**
 * Chaque entrée décrit comment atteindre les engagements affectés depuis l'entité supprimée.
 * Les compteurs de coups en découlent, ce qui évite d'écrire une requête par compteur.
 */
const ENGAGEMENTS_ATTEINTS: Record<EntiteSupprimable, (id: number) => SQL> = {
  club: (id) =>
    sql`select e.id from engagement e join tireur t on t.id = e.tireur_id where t.club_id = ${id}`,
  tireur: (id) => sql`select e.id from engagement e where e.tireur_id = ${id}`,
  stand: (id) =>
    sql`select e.id from engagement e join match m on m.id = e.match_id where m.stand_id = ${id}
        union
        select e.id from engagement e join poste p on p.id = e.poste_id where p.stand_id = ${id}`,
  'type-serie': (id) =>
    sql`select e.id from engagement e join discipline_type_serie dts on dts.discipline_id = e.discipline_id
        where dts.type_serie_id = ${id}`,
  discipline: (id) => sql`select e.id from engagement e where e.discipline_id = ${id}`,
  competition: (id) =>
    sql`select e.id from engagement e join match m on m.id = e.match_id where m.competition_id = ${id}`,
  match: (id) => sql`select e.id from engagement e where e.match_id = ${id}`,
  engagement: (id) => sql`select e.id from engagement e where e.id = ${id}`,
};

function compter(db: Db, requete: SQL): number {
  const ligne = db.get<{ n: number }>(sql`select count(*) as n from (${requete})`);
  return ligne?.n ?? 0;
}

export function impactSuppression(
  db: Db,
  entite: EntiteSupprimable,
  id: number,
): ImpactSuppression {
  const engagements = ENGAGEMENTS_ATTEINTS[entite](id);

  const impact: ImpactSuppression = {
    ...VIDE,
    engagements: compter(db, engagements),
    coups: compter(
      db,
      sql`select c.id from coup c
          join serie s on s.id = c.serie_id
          where c.valeur is not null and s.engagement_id in (${engagements})`,
    ),
  };

  switch (entite) {
    case 'club':
      impact.tireurs = compter(db, sql`select id from tireur where club_id = ${id}`);
      impact.matchs = 0;
      break;
    case 'stand':
      impact.matchs = compter(db, sql`select id from match where stand_id = ${id}`);
      break;
    case 'type-serie':
      impact.disciplines = compter(
        db,
        sql`select distinct discipline_id from discipline_type_serie where type_serie_id = ${id}`,
      );
      break;
    case 'discipline':
      impact.matchs = compter(
        db,
        sql`select distinct match_id from match_discipline where discipline_id = ${id}`,
      );
      break;
    case 'competition':
      impact.matchs = compter(db, sql`select id from match where competition_id = ${id}`);
      break;
    case 'tireur':
    case 'match':
    case 'engagement':
      break;
  }

  return impact;
}
