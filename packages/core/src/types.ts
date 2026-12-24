export const KINDS = ['person', 'email', 'phone', 'address', 'iban', 'nir', 'siret', 'siren', 'card', 'birthdate', 'plate', 'ip', 'organisation', 'custom'] as const;
export type EntityKind = (typeof KINDS)[number];

/** `certain` : format vérifié par une clé ou sans ambiguïté. `probable` : indice fort. `possible` : à trancher par une personne. */
export type Confidence = 'certain' | 'probable' | 'possible';

export type Finding = { kind: EntityKind; value: string; start: number; end: number; confidence: Confidence; source: string };

/** Une donnée personnelle, regroupant toutes ses écritures (aliases) dans l'ensemble d'un dossier. */
export type Entity = { kind: EntityKind; value: string; aliases: string[]; confidence: Confidence; source: string;
  /** Écritures qui sont aussi des mots courants (« Petit », « Grant ») : reconnues avec une majuscule ou après une civilité. */ words?: string[] };

/** Règle d'export : masquer (avec cette étiquette) ou conserver volontairement. */
export type Rule = { kind: EntityKind; value: string; aliases: string[]; action: 'redact' | 'keep'; label: string; /** Voir Entity.words. Absent : toute casse est masquée. */ words?: string[] };

export type Range = { start: number; end: number; label: string };
export type Leak = { kind: EntityKind; label: string; where: string; reason: 'value' | 'pattern'; /** Donnée trouvée par le contrôle et que personne n'a examinée : à soumettre, à ne pas journaliser. */ value?: string };
export type Warning = { code: 'IMAGES_NOT_READ' | 'EMBEDDED_IMAGES' | 'EMBEDDED_FILES_REMOVED' | 'COMMENTS_REMOVED' | 'DELETED_TEXT_REMOVED' | 'ATTACHMENTS_NOT_INCLUDED' | 'INLINE_IMAGES_REMOVED' | 'SPREADSHEET_SIMPLIFIED' | 'OCR_LOW_CONFIDENCE'; where?: string; count?: number };

/** Détecteur supplémentaire (modèle local, par exemple). Il ne renvoie que des extraits exacts : il ne réécrit jamais le texte. */
export type Detector = (text: string) => Promise<{ kind: EntityKind; value: string; confidence?: Confidence }[]>;
