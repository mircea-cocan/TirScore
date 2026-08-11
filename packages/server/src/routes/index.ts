import { ReponseHttp, routes } from '@tirscore/noyau';
import type { FastifyInstance } from 'fastify';

/**
 * Adaptateur Fastify de la table de routes du noyau (§6.1).
 *
 * Ce fichier ne connaît aucune route en particulier : il traduit le contrat du noyau en
 * enregistrements Fastify. Les points d'accès se déclarent dans `@tirscore/noyau/routes`, d'où
 * l'application autonome les sert aussi, avec les mêmes gestionnaires.
 */
export async function enregistrerRoutes(app: FastifyInstance): Promise<void> {
  for (const { methode, chemin, gestion } of routes) {
    app.route({
      method: methode,
      url: chemin,
      handler: (requete, reponse) => {
        // Les gestionnaires sont synchrones : une exception remonte telle quelle au gestionnaire
        // d'erreurs de `app.ts`, qui traduit `ErreurMetier`, `ZodError` et les contraintes SQLite.
        const resultat = gestion({
          db: app.db,
          params: (requete.params ?? {}) as Record<string, string>,
          query: (requete.query ?? {}) as Record<string, unknown>,
          corps: requete.body,
        });

        if (!(resultat instanceof ReponseHttp)) return resultat;

        for (const [nom, valeur] of Object.entries(resultat.entetes)) {
          reponse.header(nom, valeur);
        }
        reponse.status(resultat.statut);
        return resultat.corps === undefined ? reponse.send() : reponse.send(resultat.corps);
      },
    });
  }
}
