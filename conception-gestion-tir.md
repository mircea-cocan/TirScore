# Conception — Application de gestion des résultats de tir

Document de synthèse de la phase de conception. Il rassemble les entités du modèle, leurs relations et les règles métier décidées. Il servira de base avant le développement.

---

## 1. Objet et périmètre

L'application gère les résultats des matchs de tir d'**un seul club**. Deux usages coexistent :

- **Matchs internes récurrents** : chaque type de match revient à un rythme régulier (mensuel, parfois bimestriel), le week-end, réservé aux membres. Un classement par discipline est établi une fois par an, avant l'été, sur l'ensemble des éditions de l'année.
- **Compétitions interclub** : 2 à 3 par an, organisées par le club et ouvertes aux clubs de la région (par exemple un TAR sur deux jours, une compétition armes anciennes).

Choix structurants du périmètre :

- Mono-club : pas de gestion de rôles complexe ; un ou quelques administrateurs saisissent tout.
- Le **club** reste une entité à part entière, même en mono-club : cela gère naturellement les tireurs invités d'autres clubs (interclub) et évite toute refonte si le périmètre s'élargit un jour.
- Les tireurs sont identifiés par leur **numéro de licence**.

---

## 2. Entités

### Club
Le club d'appartenance d'un tireur. Conservé comme entité pour identifier les invités extérieurs et alimenter les classements interclub.
- `nom`, `n° d'affiliation`, (optionnel : comité départemental, ligue)

### Tireur
Une personne qui tire. Identifié par sa licence.
- `n° de licence`, `nom`, `prénom`, `sexe`, `année de naissance`
- rattaché à un **Club**
- La **catégorie d'âge** (poussin, benjamin, … vétéran) n'est pas stockée : elle se **calcule** à partir de l'année de naissance et de l'année de référence de la compétition.

### Compétition
Le cadre qui regroupe des matchs et au sein duquel on établit des classements. Interne (annuelle) ou interclub.
- `nom`, `type` (interne / interclub), `année` / dates
- Porte la **configuration de classement** (voir §4) :
  - axes de découpage : aucun / sexe / âge / sexe × âge
  - fonction d'agrégation : nombre `N` de matchs retenus + opération (meilleur, moyenne, somme)

### Discipline
La catégorie de tir dans laquelle on est classé (ex. P/R 831, 830, 832, ISSF standard pistolet). Réutilisable d'une compétition à l'autre.
- `nom`
- Définie comme un **enchaînement ordonné de types de série**.

### Type de série
Élément de catalogue réutilisable qui définit entièrement comment se tire et se score une série.
- `nom` (ex. « Précision C50 », « 5 gongs »)
- `cible` associée (définit aussi l'anneau intérieur / le centre quand il existe)
- `valeurs de saisie autorisées` (le domaine : 0–10, ou touché/manqué…)
- `barème` : conversion saisie → points (anneau = sa valeur ; gong touché = 20, sinon 0)
- `nombre de coups` de la série
- La **mouche / le centre**, quand la cible en a un, se détermine de deux façons selon la cible :
  - **déduite** de la valeur du coup lorsque celle-ci la code (cible décimale : 10.9) ;
  - **saisie avec le coup** lorsqu'elle ne le peut pas. Sur une cible à anneaux entiers (C50, C10),
    un 10 mouche et un 10 ordinaire s'écrivent tous deux « 10 » : la mouche est une information
    complémentaire du coup, pas un anneau supplémentaire. Le type de série fixe la valeur minimale
    d'un coup pouvant la porter.

### Stand
Le pas de tir physique du club.
- `nom`, `distance` (10 m, 25 m, 100 m)
- Composé de **Postes**.

### Poste
Un emplacement de tir dans un stand.
- `numéro`, rattaché à un **Stand**

### Match
Un moment de tir : un stand, à un instant donné. Rattaché à une compétition.
- `date` / `moment`, rattaché à un **Stand** et à une **Compétition**
- **Propose** une ou plusieurs **Disciplines** (choix libre de l'organisateur).
- Un match = une seule vague : un poste est occupé par un seul tireur. S'il faut faire tirer plus de monde que de postes, on crée un autre match sur le même stand à un autre moment.

### Engagement — *pivot du modèle*
La participation d'un tireur à un match. C'est l'entité centrale : elle réunit qui, quand, où, dans quelle discipline, et porte le résultat.
- relie un **Tireur**, un **Match**, une **Discipline** (parmi celles proposées par le match), un **Poste**
- porte le résultat : les **Séries** et leurs **Coups**

### Série
Une série tirée dans le cadre d'un engagement, d'un type donné.
- rattachée à un **Engagement** et à un **Type de série**
- contient des **Coups**

### Coup
Un impact. Seule donnée réellement saisie.
- `valeur` (validée selon les valeurs autorisées du type de série)
- rattaché à une **Série**

---

## 3. Relations

| De | Vers | Cardinalité | Sens |
|----|------|-------------|------|
| Club | Tireur | 1 → N | un club regroupe des tireurs |
| Compétition | Match | 1 → N | une compétition contient des matchs |
| Match | Stand | N → 1 | un match se déroule sur un stand |
| Stand | Poste | 1 → N | un stand compte plusieurs postes |
| Match | Discipline | N → N | un match propose une ou plusieurs disciplines |
| Discipline | Type de série | N → N (ordonné) | une discipline enchaîne des types de série |
| Tireur | Engagement | 1 → N | un tireur a plusieurs engagements |
| Match | Engagement | 1 → N | un match accueille plusieurs engagements |
| Discipline | Engagement | 1 → N | une discipline est tirée dans des engagements |
| Poste | Engagement | 1 → N | un poste est occupé (dans des matchs différents) |
| Engagement | Série | 1 → N | un engagement produit des séries |
| Type de série | Série | 1 → N | une série est d'un type |
| Série | Coup | 1 → N | une série contient des coups |

---

## 4. Règles métier

### Classement
- Le classement se fait **par discipline**, sur l'ensemble des matchs de cette discipline au sein d'une compétition.
- La règle de classement est un **paramètre de la compétition**, commun à toutes ses disciplines.
- Deux composantes :
  - **Découpage en catégories** : aucun / sexe / âge / sexe × âge. Quand les deux axes sont actifs, le classement se fait par croisement complet (Dame Junior, Homme Vétéran…).
  - **Fonction d'agrégation** des matchs d'un tireur dans une discipline : garder les `N` meilleurs, puis appliquer une opération (meilleur, moyenne, somme).
    - Interne : moyenne des 3 meilleurs (`N = 3`).
    - Interclub : meilleur match (`N = 1`).
- Le `N` sert aussi de **seuil d'éligibilité** : un tireur ayant tiré moins de `N` matchs dans la discipline n'est **pas classé**.
- Les non classés (**NC**) ne sont pas supprimés : leurs matchs et scores restent enregistrés, ils sont simplement affichés en bas du classement avec la mention « NC ».

### Catégorie d'âge
- Non stockée : dérivée de l'année de naissance du tireur et de l'année de référence de la compétition, via une table de tranches d'âge (règlement FFTir).

### Structure et saisie d'un match
- La structure d'un match (ses séries et le nombre de coups par série) se **génère automatiquement** à partir de la discipline de l'engagement : discipline → suite de types de série → séries → emplacements de coups.
- La **saisie se fait coup par coup**. Le coup est la **seule donnée saisie** — sa valeur, et sa mouche quand la cible ne permet pas de la coder.
- Tout le reste se **calcule** à partir des coups : totaux de série, total de match, comptage des 10 et des mouches, et donc l'ensemble du départage.
- La cible du type de série définit les valeurs autorisées et le score max, ce qui permet de **valider chaque coup** à la saisie.
- Les balles d'essai ne sont pas comptées et, par défaut, pas stockées.

### Match, disciplines et postes
- Un match est un **moment de tir** : un stand + un instant.
- Un match **propose librement** une ou plusieurs disciplines (aucune contrainte de compatibilité imposée par l'application ; c'est la responsabilité de l'organisateur).
- Un tireur engagé dans un match tire **une seule** des disciplines proposées.
- Un match = une vague : un poste est occupé par **un seul tireur**. La capacité d'un match est le nombre de postes de son stand.

### Cohérences vérifiées à la saisie
- Le poste d'un engagement doit appartenir au **stand du match**.
- La discipline d'un engagement doit faire partie des **disciplines proposées** par le match.
- Un tireur n'a **qu'un seul engagement par match** (pour une autre discipline, c'est un autre match).

---

## 5. Points volontairement laissés ouverts

- **Familles de score** : trois familles couvrent le périmètre avec le même squelette — précision (anneaux), comptage (barème « touché = valeur configurable, sinon 0 »), et hit factor (TSV : ajoute un temps au niveau de la phase, score = points ÷ temps). À détailler au niveau du type de série lors du développement.
- **Tranches d'âge FFTir** : table exacte à vérifier au moment du développement (elle évolue au fil des règlements).
- **Classements par équipe** : non prévus pour l'instant ; le modèle reste compatible avec un ajout ultérieur.
- **Règle d'agrégation par discipline** (plutôt que par compétition) : extension possible si un jour une compétition doit mélanger deux règles.
- **Sous-totaux par bloc / « phase »** (ex. précision puis vitesse au 25 m) : confort d'affichage, à ajouter seulement si le besoin apparaît. Aujourd'hui absorbé par la suite de types de série.

---

## 6. Schéma entité-relation (Mermaid)

```mermaid
erDiagram
    CLUB ||--o{ TIREUR : "regroupe"
    COMPETITION ||--o{ MATCH : "contient"
    MATCH }o--|| STAND : "se déroule sur"
    STAND ||--o{ POSTE : "compte"
    MATCH }o--o{ DISCIPLINE : "propose"
    DISCIPLINE }o--o{ TYPE_SERIE : "enchaîne (ordonné)"
    TIREUR ||--o{ ENGAGEMENT : "participe"
    MATCH ||--o{ ENGAGEMENT : "accueille"
    DISCIPLINE ||--o{ ENGAGEMENT : "est tirée dans"
    POSTE ||--o{ ENGAGEMENT : "occupé dans"
    ENGAGEMENT ||--o{ SERIE : "produit"
    TYPE_SERIE ||--o{ SERIE : "typée par"
    SERIE ||--o{ COUP : "contient"

    CLUB {
        string nom
        string affiliation
    }
    TIREUR {
        string licence
        string nom
        string sexe
        int annee_naissance
    }
    COMPETITION {
        string nom
        string type "interne / interclub"
        int annee
        string config_classement "axes + agrégation N"
    }
    DISCIPLINE {
        string nom
    }
    TYPE_SERIE {
        string nom
        string cible
        string valeurs_saisie
        string bareme
        int nb_coups
    }
    STAND {
        string nom
        int distance
    }
    POSTE {
        int numero
    }
    MATCH {
        datetime moment
    }
    ENGAGEMENT {
        ref tireur
        ref match
        ref discipline
        ref poste
    }
    SERIE {
        ref type_serie
    }
    COUP {
        number valeur
    }
```
