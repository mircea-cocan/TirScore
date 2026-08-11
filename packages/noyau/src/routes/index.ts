import { routesClassements } from './classements.js';
import { routesEngagements } from './engagements.js';
import { routesImportExport } from './import-export.js';
import { routesMatchs } from './matchs.js';
import { routesReferentiel } from './referentiel.js';
import { routesSante } from './sante.js';
import type { Route } from './table.js';
import { routesTableauDeBord } from './tableau-de-bord.js';

export * from './table.js';

/**
 * Tous les points d'accès de l'application (§6.1), dans l'ordre de déclaration.
 *
 * L'ordre n'a pas de portée : c'est à chaque adaptateur de résoudre les chemins. Attention en
 * particulier aux couples statique/paramétré comme `/competitions/active` et `/competitions/:id`,
 * où le segment littéral doit l'emporter.
 */
export const routes: readonly Route[] = [
  ...routesSante,
  ...routesReferentiel,
  ...routesMatchs,
  ...routesEngagements,
  ...routesClassements,
  ...routesTableauDeBord,
  ...routesImportExport,
];
