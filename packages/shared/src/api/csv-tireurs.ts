import { anneeNaissanceSchema, type Sexe } from '../domain/config.js';
import { VERSION_DOCUMENT, type DocumentTireurs, type TireurDocument } from './documents.js';

/**
 * Le fichier des tireurs en CSV — l'autre écriture du `DocumentTireurs`.
 *
 * Un fichier de licenciés arrive d'Excel ou de l'extranet fédéral, jamais en JSON. Plutôt qu'une
 * seconde voie d'import, le CSV se **traduit** en document d'échange : l'aperçu, les deux modes,
 * le bilan et la création des clubs manquants restent ceux de `importerTireurs`, inchangés. Le
 * serveur ne sait pas que le CSV existe.
 *
 * Colonnes : licence, nom, prénom, sexe, année de naissance, club. Comme partout dans les
 * documents d'échange, le club est désigné **par son nom** — un identifiant d'une instance n'a
 * aucun sens dans une autre.
 */

/** Point-virgule : le séparateur qu'attend un Excel configuré en français. */
const SEPARATEUR_EXPORT = ';';

/**
 * Marque d'ordre des octets. Sans elle, Excel lit un CSV UTF-8 en ANSI et massacre tous les
 * accents — ce qui, sur un fichier de noms propres français, se voit à la première ligne.
 */
const BOM = String.fromCharCode(0xfeff);

const ENTETES = ['licence', 'nom', 'prénom', 'sexe', 'année', 'club'] as const;

/** Les séparateurs rencontrés dans la nature : Excel français, Excel anglais, export tabulé. */
const SEPARATEURS = [';', ',', '\t'] as const;

/** Nombre de lignes fautives détaillées avant de s'en tenir au compte. */
const ERREURS_DETAILLEES = 5;

type Colonne = 'licence' | 'nom' | 'prenom' | 'sexe' | 'annee' | 'club';

/**
 * Reconnaissance des en-têtes, dans cet ordre.
 *
 * `prenom` passe avant `nom` à dessein : « prénom » contient « nom », et l'ordre inverse
 * attribuerait les deux colonnes à la même clé.
 */
const COLONNES: ReadonlyArray<readonly [Colonne, (entete: string) => boolean]> = [
  ['licence', (e) => e.includes('licence')],
  ['prenom', (e) => e.includes('prenom')],
  ['nom', (e) => e.includes('nom')],
  ['sexe', (e) => e.includes('sexe') || e.includes('genre')],
  ['annee', (e) => e.includes('annee') || e.includes('naissance')],
  ['club', (e) => e.includes('club')],
];

/**
 * Forme de comparaison d'un en-tête ou d'un sexe : sans accents, sans casse, sans ponctuation.
 * « N° de licence », « Licence » et « licence_no » désignent ainsi la même colonne.
 */
function normaliser(texte: string): string {
  return texte
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Un champ ne se protège que s'il le faut : un fichier sans guillemets se relit à l'œil.
 *
 * « S'il le faut » vaut pour **tous** les séparateurs reconnus, pas seulement celui du fichier :
 * un club nommé « Tir Sportif, Section A » passe sans dommage dans un fichier en `;`, mais le
 * premier outil qui tente la virgule le coupe en deux.
 */
function echapper(valeur: string): string {
  return SEPARATEURS.some((s) => valeur.includes(s)) || /["\r\n]/.test(valeur)
    ? `"${valeur.replaceAll('"', '""')}"`
    : valeur;
}

/** Le document des tireurs en CSV, prêt pour Excel — et relisible par `csvVersTireurs`. */
export function tireursVersCsv(document: DocumentTireurs): string {
  const lignes = [
    ENTETES.join(SEPARATEUR_EXPORT),
    ...document.tireurs.map((t) =>
      [t.licence, t.nom, t.prenom, t.sexe, String(t.anneeNaissance), t.club]
        .map((valeur) => echapper(valeur))
        .join(SEPARATEUR_EXPORT),
    ),
  ];
  // CRLF : la fin de ligne qu'attendent les tableurs sous Windows.
  return BOM + lignes.join('\r\n') + '\r\n';
}

/**
 * Découpage RFC 4180 : guillemets doublés à l'intérieur d'un champ protégé, fins de ligne CR, LF
 * ou CRLF. Un guillemet n'ouvre un champ protégé qu'en tête de champ ; ailleurs il est littéral,
 * ce qui pardonne les fichiers approximatifs au lieu de tout faire dérailler.
 */
function decouper(texte: string, separateur: string): string[][] {
  const lignes: string[][] = [];
  let champs: string[] = [];
  let courant = '';
  let protege = false;

  for (let i = 0; i < texte.length; i += 1) {
    const c = texte[i]!;

    if (protege) {
      if (c !== '"') courant += c;
      else if (texte[i + 1] === '"') {
        courant += '"';
        i += 1;
      } else protege = false;
      continue;
    }

    if (c === '"' && courant === '') protege = true;
    else if (c === separateur) {
      champs.push(courant);
      courant = '';
    } else if (c === '\n' || c === '\r') {
      // CRLF ne vaut qu'une fin de ligne.
      if (c === '\r' && texte[i + 1] === '\n') i += 1;
      champs.push(courant);
      lignes.push(champs);
      champs = [];
      courant = '';
    } else courant += c;
  }

  if (courant !== '' || champs.length > 0) {
    champs.push(courant);
    lignes.push(champs);
  }
  return lignes;
}

/** Les colonnes reconnues dans une ligne d'en-tête, par clé. */
function reconnaitre(entetes: readonly string[]): Map<Colonne, number> {
  const trouvees = new Map<Colonne, number>();
  for (const [index, brut] of entetes.entries()) {
    const entete = normaliser(brut);
    const colonne = COLONNES.find(([cle, teste]) => !trouvees.has(cle) && teste(entete));
    if (colonne) trouvees.set(colonne[0], index);
  }
  return trouvees;
}

function lireSexe(brut: string): Sexe | null {
  const valeur = normaliser(brut);
  if (['h', 'm', 'homme', 'masculin', 'male'].includes(valeur)) return 'H';
  if (['f', 'd', 'femme', 'dame', 'feminin'].includes(valeur)) return 'F';
  return null;
}

function estVide(ligne: readonly string[]): boolean {
  return ligne.every((champ) => champ.trim() === '');
}

/**
 * Un CSV de licenciés, traduit en document d'échange.
 *
 * Le séparateur se devine — celui qui fait reconnaître le plus de colonnes l'emporte — et les
 * en-têtes se lisent à l'accent et à la casse près, dans n'importe quel ordre : un fichier venu
 * d'un extranet ou retouché à la main passe sans être remis en forme.
 *
 * Rien n'est deviné en revanche sur les lignes : une ligne illisible **interrompt l'import**
 * plutôt que d'être écartée en silence. Importer 149 tireurs sur 150 sans le dire serait la pire
 * des issues — on ne s'en apercevrait qu'au pas de tir.
 *
 * @throws {Error} si l'en-tête est incomplet ou si une ligne est invalide, avec le détail.
 */
export function csvVersTireurs(texte: string): DocumentTireurs {
  const contenu = texte.startsWith(BOM) ? texte.slice(1) : texte;
  if (contenu.trim() === '') throw new Error('Ce fichier CSV est vide.');

  // Le bon séparateur est celui qui donne un en-tête lisible, pas le plus fréquent : une liste de
  // clubs « Tir Sportif, Section A » ferait gagner la virgule sur un fichier pourtant en `;`.
  const essais = SEPARATEURS.map((separateur) => {
    const lignes = decouper(contenu, separateur);
    return { separateur, lignes, colonnes: reconnaitre(lignes[0] ?? []) };
  });
  const meilleur = essais.reduce((a, b) => (b.colonnes.size > a.colonnes.size ? b : a));

  const manquantes = COLONNES.map(([cle]) => cle).filter((cle) => !meilleur.colonnes.has(cle));
  if (manquantes.length > 0) {
    throw new Error(
      `Colonnes introuvables dans la première ligne : ${manquantes.join(', ')}. ` +
        `Attendu un en-tête du genre « ${ENTETES.join(SEPARATEUR_EXPORT)} ».`,
    );
  }

  const champ = (ligne: readonly string[], cle: Colonne) =>
    (ligne[meilleur.colonnes.get(cle)!] ?? '').trim();

  const tireurs: TireurDocument[] = [];
  const problemes: string[] = [];

  for (const [index, ligne] of meilleur.lignes.slice(1).entries()) {
    if (estVide(ligne)) continue;
    // +2 : la ligne d'en-tête, et le décompte à partir de 1 qu'affiche un tableur.
    const numero = index + 2;

    const licence = champ(ligne, 'licence');
    const nom = champ(ligne, 'nom');
    const prenom = champ(ligne, 'prenom');
    const club = champ(ligne, 'club');
    const sexe = lireSexe(champ(ligne, 'sexe'));
    const annee = anneeNaissanceSchema.safeParse(Number(champ(ligne, 'annee')));

    const vides = (
      [
        ['licence', licence],
        ['nom', nom],
        ['prénom', prenom],
        ['club', club],
      ] as const
    )
      .filter(([, valeur]) => valeur === '')
      .map(([cle]) => cle);

    if (vides.length > 0) problemes.push(`ligne ${numero} : ${vides.join(', ')} manquant`);
    else if (sexe === null) {
      problemes.push(`ligne ${numero} : sexe « ${champ(ligne, 'sexe')} » non reconnu (H ou F)`);
    } else if (!annee.success) {
      problemes.push(`ligne ${numero} : année « ${champ(ligne, 'annee')} » invalide`);
    } else tireurs.push({ licence, nom, prenom, sexe, anneeNaissance: annee.data, club });
  }

  if (problemes.length > 0) {
    const listees = problemes.slice(0, ERREURS_DETAILLEES).join(' ; ');
    const reste = problemes.length - ERREURS_DETAILLEES;
    throw new Error(reste > 0 ? `${listees} ; et ${reste} autre(s) ligne(s)` : listees);
  }
  if (tireurs.length === 0) throw new Error('Ce fichier CSV ne contient aucun tireur.');

  /*
   * Les clubs du document sont ceux que les lignes citent : `importerTireurs` exige que tout club
   * référencé existe en base ou figure ici.
   *
   * Leur affiliation est `null`, faute de colonne pour la porter — et c'est pour ce cas que
   * `importerTireurs` ne réécrit plus une affiliation connue avec un vide : réimporter la liste
   * des licenciés effacerait sinon les numéros d'affiliation de tous les clubs.
   */
  const clubs = [...new Set(tireurs.map((t) => t.club))].sort((a, b) => a.localeCompare(b, 'fr'));

  return {
    format: 'tirscore.tireurs',
    version: VERSION_DOCUMENT,
    clubs: clubs.map((nom) => ({ nom, affiliation: null })),
    tireurs,
  };
}
