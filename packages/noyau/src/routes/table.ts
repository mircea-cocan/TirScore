import type { Db } from '../db/types.js';

/**
 * Table de routes, indépendante du transport (§6.1).
 *
 * Une route est déclarée une fois et servie par deux adaptateurs : Fastify sur le Pi, et le routeur
 * en mémoire de l'application autonome. C'est ce qui garantit qu'il n'existe qu'une seule
 * définition de l'API — une route ajoutée ici existe des deux côtés par construction.
 *
 * Les gestionnaires sont **synchrones**, comme les services et comme les deux pilotes SQLite. Ce
 * n'est pas une commodité : c'est ce qui rend impossible l'`await` au milieu d'une transaction, la
 * faute que le projet redoute le plus (§3).
 */

export type Methode = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Ce que le transport doit fournir à un gestionnaire. */
export interface Contexte {
  db: Db;
  /** Segments nommés du chemin, bruts : c'est le gestionnaire qui les valide avec Zod. */
  params: Record<string, string>;
  query: Record<string, unknown>;
  corps: unknown;
}

/**
 * Réponse enrichie, pour les cas qui ne se résument pas à « 200 + ce que je renvoie » :
 * un 201 à la création, un 204 sans corps à la suppression, un en-tête de téléchargement à l'export.
 */
export class ReponseHttp {
  constructor(
    readonly statut: number,
    readonly corps: unknown,
    readonly entetes: Readonly<Record<string, string>> = {},
  ) {}
}

/** 201 : la ressource vient d'être créée. */
export const cree = (corps: unknown): ReponseHttp => new ReponseHttp(201, corps);

/** 204 : effectué, rien à renvoyer. */
export const sansContenu = (): ReponseHttp => new ReponseHttp(204, undefined);

/** 200 avec en-tête de téléchargement : le navigateur propose d'enregistrer le fichier. */
export const telechargement = (corps: unknown, nomFichier: string): ReponseHttp =>
  new ReponseHttp(200, corps, {
    'Content-Disposition': `attachment; filename="${nomFichier}"`,
  });

export interface Route {
  methode: Methode;
  chemin: string;
  gestion: (contexte: Contexte) => unknown;
}

export function route(
  methode: Methode,
  chemin: string,
  gestion: (contexte: Contexte) => unknown,
): Route {
  return { methode, chemin, gestion };
}
