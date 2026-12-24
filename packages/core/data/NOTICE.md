# Lexique embarqué

`lexique.gz` est produit par `scripts/build-lexicon.py` à partir de :

- prénoms, patronymes et communes : `@socialgouv/match-entities` 1.x (Apache-2.0), d'après les jeux ouverts « Liste de prénoms et patronymes » (data.gouv.fr) et « Correspondance code INSEE – code postal » (Opendatasoft) ;
- mots français : `an-array-of-french-words` 2.0.0 (MIT, © Titus Wormer).

Formes repliées (minuscules, sans accents), triées et dédoublonnées. Aucune donnée personnelle : des listes de prénoms et de noms, sans lien entre eux.
