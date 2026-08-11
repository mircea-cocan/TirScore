import { ErreurMetier, ReponseHttp, type Route, routes } from '@tirscore/noyau';
import { ZodError } from 'zod';
import type { SessionLocale } from './session.js';

/**
 * Routeur local : le transport de l'application autonome (§4.2 de sa conception).
 *
 * Il résout les mêmes chemins que Fastify, sur la même table de routes, et rend une `Response`
 * standard. Le client d'API ne fait donc aucune différence entre le Pi et l'appareil — c'est ce qui
 * permet aux onze écrans de fonctionner à l'identique dans les deux modes.
 *
 * La traduction des erreurs reproduit **exactement** celle de `app.ts`. Un écart de code de statut
 * suffirait à faire diverger les écrans : la confirmation « changer quand même » de la fiche de
 * match, par exemple, se déclenche sur un 409 précis.
 */

interface CheminAnalyse {
  segments: string[];
  requete: URLSearchParams;
}

function analyser(chemin: string): CheminAnalyse {
  const [avant, apres] = chemin.split('?');
  return {
    segments: (avant ?? '').split('/').filter((s) => s.length > 0),
    requete: new URLSearchParams(apres ?? ''),
  };
}

interface Correspondance {
  route: Route;
  params: Record<string, string>;
  /** Nombre de segments littéraux : départage les routes qui se recouvrent. */
  litteraux: number;
}

function apparier(route: Route, segments: string[]): Correspondance | null {
  const motif = route.chemin.split('/').filter((s) => s.length > 0);
  if (motif.length !== segments.length) return null;

  const params: Record<string, string> = {};
  let litteraux = 0;

  for (const [index, piece] of motif.entries()) {
    const valeur = segments[index] ?? '';
    if (piece.startsWith(':')) {
      params[piece.slice(1)] = decodeURIComponent(valeur);
    } else if (piece === valeur) {
      litteraux += 1;
    } else {
      return null;
    }
  }

  return { route, params, litteraux };
}

/**
 * Route la plus spécifique parmi celles qui correspondent.
 *
 * `/competitions/active` et `/competitions/:id` s'apparient toutes deux à `/competitions/active` :
 * le segment littéral doit l'emporter, exactement comme le fait l'arbre de routage de Fastify.
 * Sans cette règle, demander la compétition active reviendrait à chercher une compétition d'
 * identifiant « active ».
 */
function resoudre(methode: string, segments: string[]): Correspondance | null {
  const candidats = routes
    .filter((route) => route.methode === methode)
    .map((route) => apparier(route, segments))
    .filter((c): c is Correspondance => c !== null)
    .sort((a, b) => b.litteraux - a.litteraux);

  return candidats[0] ?? null;
}

function json(statut: number, corps: unknown, entetes: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { 'Content-Type': 'application/json', ...entetes },
  });
}

/** Reproduit le gestionnaire d'erreurs du serveur (`app.ts`), code de statut compris. */
function versReponse(erreur: unknown): Response {
  if (erreur instanceof ErreurMetier) {
    return json(erreur.statut, {
      erreur: erreur.code,
      message: erreur.message,
      details: erreur.details,
    });
  }
  if (erreur instanceof ZodError) {
    return json(400, {
      erreur: 'requete_invalide',
      message: 'Contrat de requête non respecté',
      details: erreur.issues,
    });
  }

  const message = erreur instanceof Error ? erreur.message : String(erreur);
  if (message.includes('UNIQUE constraint failed')) {
    return json(409, {
      erreur: 'conflit',
      message: 'Contrainte d’unicité violée',
      details: message,
    });
  }
  if (message.includes('FOREIGN KEY constraint failed')) {
    return json(400, {
      erreur: 'requete_invalide',
      message: 'Référence inexistante (clé étrangère)',
      details: message,
    });
  }

  // Rien n'est masqué en mode autonome : il n'y a pas de serveur dont il faudrait taire l'état
  // interne, et l'opérateur est seul à pouvoir diagnostiquer sur le pas de tir.
  return json(500, { erreur: 'erreur_serveur', message });
}

export type Transport = (chemin: string, options?: RequestInit) => Promise<Response>;

export function creerTransportLocal(session: SessionLocale): Transport {
  return async (chemin, options) => {
    const methode = (options?.method ?? 'GET').toUpperCase();
    const { segments, requete } = analyser(chemin);

    const correspondance = resoudre(methode, segments);
    if (!correspondance) {
      return json(404, { erreur: 'introuvable', message: `Route inconnue : ${chemin}` });
    }

    let corps: unknown;
    if (typeof options?.body === 'string' && options.body.trim() !== '') {
      try {
        corps = JSON.parse(options.body);
      } catch {
        return json(400, { erreur: 'requete_invalide', message: 'Corps JSON illisible' });
      }
    }

    try {
      const resultat = correspondance.route.gestion({
        db: session.base.db,
        params: correspondance.params,
        query: Object.fromEntries(requete.entries()),
        corps,
      });

      // Toute méthode autre que GET a pu écrire : on enregistre, sans attendre, pour ne pas
      // retarder l'affichage du coup qui vient d'être saisi.
      if (methode !== 'GET') session.planifierEnregistrement();

      if (!(resultat instanceof ReponseHttp)) return json(200, resultat);
      if (resultat.corps === undefined) {
        return new Response(null, { status: resultat.statut, headers: resultat.entetes });
      }
      return json(resultat.statut, resultat.corps, { ...resultat.entetes });
    } catch (erreur) {
      return versReponse(erreur);
    }
  };
}
