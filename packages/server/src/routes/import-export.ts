import {
  documentCompetitionSchema,
  documentDisciplinesSchema,
  documentStandsSchema,
  documentTireursSchema,
  idParamSchema,
  importSchema,
} from '@tirscore/shared';
import type { FastifyInstance } from 'fastify';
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

/**
 * Échange de configuration par fichier JSON (§10, étape 1).
 *
 * L'import propose un **aperçu** avant d'écrire, comme la suppression propose son décompte :
 * l'administration annonce toujours ce qu'elle s'apprête à faire.
 */
export async function routesImportExport(app: FastifyInstance): Promise<void> {
  const { db } = app;

  app.get('/configuration/disciplines/export', async (_requete, reponse) => {
    const document = exporterDisciplines(db);
    return reponse
      .header('Content-Disposition', `attachment; filename="${nomFichier('disciplines')}"`)
      .send(document);
  });

  app.post('/configuration/disciplines/import', async (requete) => {
    const { document, mode, apercu } = importSchema.parse(requete.body);
    return importerDisciplines(db, lire(documentDisciplinesSchema, document), mode, apercu);
  });

  app.get('/configuration/stands/export', async (_requete, reponse) => {
    const document = exporterStands(db);
    return reponse
      .header('Content-Disposition', `attachment; filename="${nomFichier('stands')}"`)
      .send(document);
  });

  app.post('/configuration/stands/import', async (requete) => {
    const { document, mode, apercu } = importSchema.parse(requete.body);
    return importerStands(db, lire(documentStandsSchema, document), mode, apercu);
  });

  // Un même document porte les clubs et les tireurs : un tireur sans son club n'a pas de sens.
  app.get('/configuration/tireurs/export', async (_requete, reponse) => {
    const document = exporterTireurs(db);
    return reponse
      .header('Content-Disposition', `attachment; filename="${nomFichier('tireurs')}"`)
      .send(document);
  });

  app.post('/configuration/tireurs/import', async (requete) => {
    const { document, mode, apercu } = importSchema.parse(requete.body);
    return importerTireurs(db, lire(documentTireursSchema, document), mode, apercu);
  });

  /** Archive complète d'une compétition : elle, ce qu'elle référence, et ses résultats. */
  app.get('/competitions/:id/export', async (requete, reponse) => {
    const { id } = idParamSchema.parse(requete.params);
    const document = exporterCompetition(db, id);
    return reponse
      .header(
        'Content-Disposition',
        `attachment; filename="${nomFichier(`competition-${document.competition.annee}`)}"`,
      )
      .send(document);
  });

  app.post('/competitions/import', async (requete) => {
    const { document, mode, apercu } = importSchema.parse(requete.body);
    return importerCompetition(db, lire(documentCompetitionSchema, document), mode, apercu);
  });
}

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
