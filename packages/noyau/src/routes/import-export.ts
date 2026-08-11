import {
  documentCompetitionSchema,
  documentDisciplinesSchema,
  documentStandsSchema,
  documentTireursSchema,
  idParamSchema,
  importSchema,
} from '@tirscore/shared';
import { ZodError } from 'zod';
import { exporterCompetition, importerCompetition } from '../services/echange-competition.js';
import { requeteInvalide } from '../services/erreurs.js';
import {
  exporterDisciplines,
  exporterStands,
  exporterTireurs,
  importerDisciplines,
  importerStands,
  importerTireurs,
} from '../services/import-export.js';
import { route, telechargement } from './table.js';

/**
 * Échange de configuration par fichier JSON (§10, étape 1).
 *
 * L'import propose un **aperçu** avant d'écrire, comme la suppression propose son décompte :
 * l'administration annonce toujours ce qu'elle s'apprête à faire.
 */
export const routesImportExport = [
  route('GET', '/configuration/disciplines/export', ({ db }) =>
    telechargement(exporterDisciplines(db), nomFichier('disciplines')),
  ),

  route('POST', '/configuration/disciplines/import', ({ db, corps }) => {
    const { document, mode, apercu } = importSchema.parse(corps);
    return importerDisciplines(db, lire(documentDisciplinesSchema, document), mode, apercu);
  }),

  route('GET', '/configuration/stands/export', ({ db }) =>
    telechargement(exporterStands(db), nomFichier('stands')),
  ),

  route('POST', '/configuration/stands/import', ({ db, corps }) => {
    const { document, mode, apercu } = importSchema.parse(corps);
    return importerStands(db, lire(documentStandsSchema, document), mode, apercu);
  }),

  // Un même document porte les clubs et les tireurs : un tireur sans son club n'a pas de sens.
  route('GET', '/configuration/tireurs/export', ({ db }) =>
    telechargement(exporterTireurs(db), nomFichier('tireurs')),
  ),

  route('POST', '/configuration/tireurs/import', ({ db, corps }) => {
    const { document, mode, apercu } = importSchema.parse(corps);
    return importerTireurs(db, lire(documentTireursSchema, document), mode, apercu);
  }),

  /** Archive complète d'une compétition : elle, ce qu'elle référence, et ses résultats. */
  route('GET', '/competitions/:id/export', ({ db, params }) => {
    const { id } = idParamSchema.parse(params);
    const document = exporterCompetition(db, id);
    return telechargement(document, nomFichier(`competition-${document.competition.annee}`));
  }),

  route('POST', '/competitions/import', ({ db, corps }) => {
    const { document, mode, apercu } = importSchema.parse(corps);
    return importerCompetition(db, lire(documentCompetitionSchema, document), mode, apercu);
  }),
];

/**
 * Valide le document et traduit l'échec en message lisible : un fichier importé vient souvent
 * d'ailleurs, l'erreur doit dire ce qui cloche plutôt que d'exposer une trace Zod brute.
 */
function lire<T>(schema: { parse: (valeur: unknown) => T }, document: unknown): T {
  try {
    return schema.parse(document);
  } catch (erreur) {
    if (erreur instanceof ZodError) {
      const details = erreur.issues.map((i) => `${i.path.join('.') || 'document'} : ${i.message}`);
      throw requeteInvalide(`Fichier non conforme — ${details[0]}`, details);
    }
    throw erreur;
  }
}

function nomFichier(sujet: string): string {
  const jour = new Date().toISOString().slice(0, 10);
  return `tirscore-${sujet}-${jour}.json`;
}
