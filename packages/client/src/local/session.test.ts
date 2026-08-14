import 'fake-indexeddb/auto';
import { club } from '@tirscore/noyau';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ouvrirBaseLocale } from './base.js';
import { effacer, enregistrer, lireEmplacements } from './persistance.js';
import { ouvrirSessionLocale, rechargerApresEnregistrement } from './session.js';

/**
 * La persistance est le point où l'application autonome peut coûter une journée de match. Elle est
 * donc éprouvée ici, et pas seulement sur l'appareil : reprise après fermeture, rotation des deux
 * emplacements, et repli sur le filet quand l'image la plus récente est illisible.
 */

let SQL: SqlJsStatic;

beforeAll(async () => {
  SQL = await initSqlJs();
});

beforeEach(async () => {
  await effacer();
});

describe('session locale', () => {
  it('repart d’une base neuve quand rien n’est enregistré', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });

    expect(session.origine).toBe('neuve');
    expect(session.base.db.select().from(club).all()).toEqual([]);

    await session.fermer();
  });

  it('retrouve les données après fermeture et réouverture', async () => {
    const premiere = await ouvrirSessionLocale({ sqlJs: SQL });
    premiere.base.db.insert(club).values({ nom: 'Le Stand du Coin' }).run();
    premiere.planifierEnregistrement();
    await premiere.fermer();

    const seconde = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(seconde.origine).toBe('courant');
    expect(
      seconde.base.db
        .select()
        .from(club)
        .all()
        .map((c) => c.nom),
    ).toEqual(['Le Stand du Coin']);

    await seconde.fermer();
  });

  it('n’abandonne pas une saisie en attente à la fermeture', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });
    session.base.db.insert(club).values({ nom: 'Dernière minute' }).run();

    // L'enregistrement est différé : fermer sans le vider perdrait les derniers coups.
    session.planifierEnregistrement();
    await session.fermer();

    const { courant } = await lireEmplacements();
    expect(courant).not.toBeNull();

    const reprise = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(reprise.base.db.select().from(club).all()).toHaveLength(1);
    await reprise.fermer();
  });

  it('fait tourner les deux emplacements', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });

    session.base.db.insert(club).values({ nom: 'Premier' }).run();
    await session.enregistrerMaintenant();
    session.base.db.insert(club).values({ nom: 'Second' }).run();
    await session.enregistrerMaintenant();
    await session.fermer();

    const { courant, precedent } = await lireEmplacements();
    expect(courant).not.toBeNull();
    // Le filet existe et porte bien l'état antérieur, pas une copie du courant.
    expect(precedent).not.toBeNull();

    const ancienne = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(ancienne.base.db.select().from(club).all()).toHaveLength(2);
    await ancienne.fermer();

    const basePrecedente = new SQL.Database(precedent!);
    const noms = basePrecedente
      .exec('select nom from club')
      .flatMap((r) => r.values.map((l) => String(l[0])));
    expect(noms).toEqual(['Premier']);
    basePrecedente.close();
  });

  it('se replie sur l’emplacement précédent si l’image courante est illisible', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });
    session.base.db.insert(club).values({ nom: 'Sauvé par le filet' }).run();
    await session.enregistrerMaintenant();
    await session.fermer();

    // Simule un enregistrement interrompu : le courant est tronqué, le précédent est sain.
    const { courant } = await lireEmplacements();
    await enregistrer(courant!.slice(0, 64));

    const reprise = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(reprise.origine).toBe('precedent');
    expect(
      reprise.base.db
        .select()
        .from(club)
        .all()
        .map((c) => c.nom),
    ).toEqual(['Sauvé par le filet']);

    await reprise.fermer();
  });

  it('n’autorise le rechargement qu’une fois l’image acquise', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });
    session.base.db.insert(club).values({ nom: 'Importé juste avant' }).run();

    // L'écriture est différée : à cet instant, IndexedDB ne contient encore rien.
    session.planifierEnregistrement();
    expect((await lireEmplacements()).courant).toBeNull();

    // Le rechargement détruit la page, donc la base en mémoire. Il ne doit donc survenir qu'une
    // fois l'image acquise — c'est très exactement le défaut qui faisait disparaître un transfert
    // direct pourtant réussi. La lecture est lancée au moment du rechargement : si le vidage
    // n'avait pas eu lieu avant, elle ne trouverait rien.
    const lectures: ReturnType<typeof lireEmplacements>[] = [];
    await rechargerApresEnregistrement(session, () => void lectures.push(lireEmplacements()));

    expect(lectures).toHaveLength(1);
    expect((await lectures[0]!).courant).not.toBeNull();

    // Et la page qui repart — sans que la session ait été fermée proprement — retrouve tout.
    const reprise = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(reprise.base.db.select().from(club).all()).toHaveLength(1);
    await reprise.fermer();
  });

  it('recharge sans broncher en mode club, où il n’y a pas de session', async () => {
    const recharges: number[] = [];
    await rechargerApresEnregistrement(null, () => void recharges.push(1));
    expect(recharges).toHaveLength(1);
  });

  it('une session abandonnée n’écrase pas la sauvegarde qui vient d’être restaurée', async () => {
    const session = await ouvrirSessionLocale({ sqlJs: SQL });
    session.base.db.insert(club).values({ nom: 'Avant restauration' }).run();
    await session.enregistrerMaintenant();

    // Une sauvegarde venue d'ailleurs, comme un fichier `.sqlite` rouvert.
    const autre = await ouvrirBaseLocale({ sqlJs: SQL });
    autre.db.insert(club).values({ nom: 'Restauré' }).run();
    const sauvegarde = autre.exporter();
    autre.fermer();

    // L'ordre du vrai parcours : on renonce à la base en mémoire, puis on dépose la sauvegarde.
    session.abandonner();
    await enregistrer(sauvegarde);

    // Le rechargement déclenche `pagehide`, donc cet appel. Sans l'abandon, il réécrirait la base
    // d'avant la restauration par-dessus — et la restauration serait annulée par son propre
    // rechargement.
    await session.enregistrerMaintenant();
    session.planifierEnregistrement();
    await session.enregistrerMaintenant();

    const reprise = await ouvrirSessionLocale({ sqlJs: SQL });
    expect(
      reprise.base.db
        .select()
        .from(club)
        .all()
        .map((c) => c.nom),
    ).toEqual(['Restauré']);
    await reprise.fermer();
  });
});
