import { describe, expect, it } from 'vitest';
import { csvVersTireurs, tireursVersCsv } from './csv-tireurs.js';
import { documentTireursSchema, type DocumentTireurs } from './documents.js';

const BOM = String.fromCharCode(0xfeff);

const document: DocumentTireurs = {
  format: 'tirscore.tireurs',
  version: 1,
  clubs: [
    { nom: 'Stand de Genève', affiliation: 'FST-1234' },
    { nom: 'Tir Sportif, Section A', affiliation: null },
  ],
  tireurs: [
    {
      licence: '001',
      nom: 'Müller',
      prenom: 'Jean-Luc',
      sexe: 'H',
      anneeNaissance: 1978,
      club: 'Stand de Genève',
    },
    {
      licence: '002',
      nom: 'Favre',
      prenom: 'Anne',
      sexe: 'F',
      anneeNaissance: 2004,
      club: 'Tir Sportif, Section A',
    },
  ],
};

describe('tireursVersCsv', () => {
  it('ouvre par la marque d’ordre des octets, sans quoi Excel casse les accents', () => {
    const csv = tireursVersCsv(document);
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv).toContain('Müller');
  });

  it('sépare par point-virgule, comme l’attend un Excel français', () => {
    expect(tireursVersCsv(document)).toContain('licence;nom;prénom;sexe;année;club');
  });

  it('protège le champ qui contient le séparateur, et lui seul', () => {
    const lignes = tireursVersCsv(document).trimEnd().split('\r\n');
    expect(lignes[2]).toBe('002;Favre;Anne;F;2004;"Tir Sportif, Section A"');
    expect(lignes[1]).toBe('001;Müller;Jean-Luc;H;1978;Stand de Genève');
  });
});

describe('csvVersTireurs', () => {
  it('relit ce que l’export a écrit', () => {
    const relu = csvVersTireurs(tireursVersCsv(document));
    expect(relu.tireurs).toEqual(document.tireurs);
    // Les clubs se déduisent des lignes : leur affiliation, absente du CSV, ne s'invente pas.
    expect(relu.clubs.map((c) => c.nom)).toEqual(['Stand de Genève', 'Tir Sportif, Section A']);
  });

  it('produit un document que le schéma d’échange accepte', () => {
    expect(documentTireursSchema.safeParse(csvVersTireurs(tireursVersCsv(document))).success).toBe(
      true,
    );
  });

  it('devine la virgule et la tabulation comme séparateurs', () => {
    const attendu = { licence: '7', nom: 'Dupont', prenom: 'Léa', club: 'ASC' };
    for (const s of [',', '\t', ';']) {
      const csv =
        ['licence', 'nom', 'prénom', 'sexe', 'année', 'club'].join(s) +
        '\n' +
        ['7', 'Dupont', 'Léa', 'F', '1999', 'ASC'].join(s);
      expect(csvVersTireurs(csv).tireurs[0]).toMatchObject(attendu);
    }
  });

  it('préfère le séparateur qui donne un en-tête lisible, pas le plus fréquent', () => {
    // Deux virgules dans les données, une seule colonne reconnue si la virgule l'emportait.
    const csv = 'licence;nom;prénom;sexe;année;club\n9;Roy;Max;H;1990;"Tir, Section B, Nord"';
    expect(csvVersTireurs(csv).tireurs[0]!.club).toBe('Tir, Section B, Nord');
  });

  it('lit les en-têtes à l’accent, à la casse et à l’ordre près', () => {
    const csv = 'CLUB;Année de naissance;Sexe;Prénom;NOM;N° de licence\nASC;1990;Homme;Max;Roy;42';
    expect(csvVersTireurs(csv).tireurs[0]).toEqual({
      licence: '42',
      nom: 'Roy',
      prenom: 'Max',
      sexe: 'H',
      anneeNaissance: 1990,
      club: 'ASC',
    });
  });

  it('accepte les écritures courantes du sexe', () => {
    const lire = (sexe: string) =>
      csvVersTireurs(`licence;nom;prénom;sexe;année;club\n1;A;B;${sexe};1990;C`).tireurs[0]!.sexe;
    for (const masculin of ['H', 'h', 'M', 'Homme', 'masculin']) expect(lire(masculin)).toBe('H');
    for (const feminin of ['F', 'f', 'D', 'Dame', 'Femme', 'féminin'])
      expect(lire(feminin)).toBe('F');
  });

  it('ignore les lignes vides que laisse un tableur', () => {
    const csv = 'licence;nom;prénom;sexe;année;club\n1;A;B;H;1990;C\n\n;;;;;\n';
    expect(csvVersTireurs(csv).tireurs).toHaveLength(1);
  });

  it('dédoublonne et ordonne les clubs cités', () => {
    const csv =
      'licence;nom;prénom;sexe;année;club\n1;A;B;H;1990;Zurich\n2;C;D;F;1991;Aarau\n3;E;F;H;1992;Zurich';
    expect(csvVersTireurs(csv).clubs).toEqual([
      { nom: 'Aarau', affiliation: null },
      { nom: 'Zurich', affiliation: null },
    ]);
  });

  /*
   * Le refus plutôt que l'oubli : importer 149 tireurs sur 150 sans le dire serait la pire des
   * issues, car on ne s'en apercevrait qu'au pas de tir, le manquant devant sa cible.
   */
  it('refuse le fichier entier dès qu’une ligne est illisible, en nommant la ligne', () => {
    const csv = 'licence;nom;prénom;sexe;année;club\n1;A;B;H;1990;C\n2;D;E;X;1991;F';
    expect(() => csvVersTireurs(csv)).toThrow(/ligne 3 .*sexe/);
  });

  it('nomme la ligne d’après le numéro qu’affiche le tableur', () => {
    const csv = 'licence;nom;prénom;sexe;année;club\n1;A;B;H;1990;C\n;D;E;H;1991;F';
    expect(() => csvVersTireurs(csv)).toThrow(/ligne 3 : licence manquant/);
  });

  it('s’en tient au compte au-delà de cinq lignes fautives', () => {
    const mauvaises = Array.from({ length: 7 }, (_, i) => `${i};A;B;X;1990;C`).join('\n');
    expect(() => csvVersTireurs(`licence;nom;prénom;sexe;année;club\n${mauvaises}`)).toThrow(
      /et 2 autre\(s\) ligne\(s\)/,
    );
  });

  it('rejette une année hors des bornes du millésime', () => {
    const csv = 'licence;nom;prénom;sexe;année;club\n1;A;B;H;99;C';
    expect(() => csvVersTireurs(csv)).toThrow(/année « 99 » invalide/);
  });

  it('dit quelles colonnes manquent au lieu de deviner', () => {
    expect(() => csvVersTireurs('licence;nom;club\n1;A;C')).toThrow(/prenom, sexe, annee/);
  });

  it('refuse un fichier vide ou sans aucune ligne de tireur', () => {
    expect(() => csvVersTireurs('   ')).toThrow(/vide/);
    expect(() => csvVersTireurs('licence;nom;prénom;sexe;année;club\n')).toThrow(/aucun tireur/);
  });
});
