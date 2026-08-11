/** Erreurs métier traduites en codes HTTP par le gestionnaire d'erreurs de Fastify. */

export class ErreurMetier extends Error {
  constructor(
    readonly statut: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ErreurMetier';
  }
}

export const introuvable = (quoi: string, id?: number | string) =>
  new ErreurMetier(
    404,
    'introuvable',
    id === undefined ? `${quoi} introuvable` : `${quoi} ${id} introuvable`,
  );

export const conflit = (message: string, details?: unknown) =>
  new ErreurMetier(409, 'conflit', message, details);

export const requeteInvalide = (message: string, details?: unknown) =>
  new ErreurMetier(400, 'requete_invalide', message, details);
