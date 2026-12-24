# @aismarttalk/anondocs-core

Moteur de caviardage de documents, 100 % local : aucun appel réseau, aucun modèle distant. Licence MIT.

- **Lit** les PDF, scans (OCR français embarqué), Word (images comprises), Excel, e-mails `.eml` et Outlook `.msg`, images et textes. `unpack` ouvre les ZIP et les pièces jointes.
- **Trouve** les données personnelles : formats vérifiables (IBAN, numéro de Sécurité sociale, SIRET, carte…) et noms, regroupés à l'échelle d'un dossier.
- **Caviarde** : les PDF sont aplatis en images (rien ne subsiste sous les cadres noirs), les Word gardent leur mise en forme et perdent commentaires, auteurs et métadonnées, les Excel sont reconstruits sans formule ni contenu masqué.
- **Attaque** chaque copie produite pour y rechercher ce qui devait disparaître.

```ts
import { analyse, Ocr, read, redact } from '@aismarttalk/anondocs-core';

const ocr = await Ocr.create();
const { text } = await read(bytes, { fileName: 'note.pdf', ocr });
const entities = await analyse([text]);            // une entrée par personne ou numéro, avec sa confiance
const rules = entities.map((e) => ({ kind: e.kind, value: e.value, aliases: e.aliases, action: 'redact', label: 'MASQUÉ' }));
const copy = await redact(bytes, rules, { fileName: 'note.pdf', ocr });
if (copy.leaks.length) throw new Error('Un élément masqué reste lisible');
await ocr.close();
```

`analyse(textes, { detectors: [async (texte) => [{ kind: 'person', value: 'extrait exact', confidence: 'probable' }]] })` ajoute un détecteur, par exemple un modèle local. Il ne peut que citer des extraits exacts du texte : il ne réécrit jamais le document.

![Un PDF avant et après : les noms, le téléphone, l'IBAN et l'adresse sont remplacés par des cadres numérotés](./docs/avant-apres.png)

## Ce que vaut la détection

Phrases types de documents RH, noms tirés au hasard, dont des noms qui sont aussi des mots (« Page », « Iris »). Un premier passage sur 2 160 mentions jamais vues pendant l'écriture des règles, en décembre 2026 : 76 % proposées au masquage, 20 % posées en question, **4 % manquées**. Ce sont des textes synthétiques : mesurez sur vos propres documents.

`npm run bench` relance les jeux de réglage, `node bench/final.mjs` le dernier jeu, `node bench/scale.mjs` un gros dossier (300 pages analysées en moins d'une seconde, hors lecture des scans).

## Limites

- La détection des noms repose sur des règles et un lexique embarqué (prénoms, noms, communes, mots français : `data/NOTICE.md`) : un nom peut lui échapper. Une confiance `possible` est une question à poser à une personne, pas une décision.
- Le contrôle des fuites recherche les valeurs connues, y compris collées, coupées ou en lettres espacées, et les formats vérifiables. Une donnée découverte à ce moment est renvoyée dans `leaks[].value` : à soumettre à une personne. Il ne peut pas signaler un nom que personne n'a repéré.
- Un Word ne garde que ses parties connues : signatures, macros, tâches, extensions et documents incorporés sont retirés. Le RTF, les anciens `.doc`/`.xls` et PowerPoint sont refusés.
- Un scan couché n'est pas redressé (avertissement `OCR_LOW_CONFIDENCE`).
- Dans un Word, les images PNG, JPEG et WebP sont lues et caviardées ; les autres (EMF, WMF, SVG) sont seulement signalées (`EMBEDDED_IMAGES`). L'écriture manuscrite est rarement lue.
- Une personne peut rester reconnaissable par le contexte (« la directrice du site de Brest »). Une relecture humaine reste nécessaire.
