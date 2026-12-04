# ArtisanIA V7 — dictionnaire des données V1–V6

Date : 3 décembre 2026  
Branche inspectée : `platform/v7-cloud-foundation`  
Statut : inventaire technique basé sur les structures et formulaires observés dans le code. Ce document prépare le schéma SQL ; il ne constitue pas encore une migration.

## 1. Principes de conversion

1. Les identifiants locaux existants sont conservés comme `legacy_id` et associés à un nouvel identifiant cloud via une table de correspondance.
2. Chaque donnée métier appartient à un `tenant_id` (entreprise). Ce tenant est déterminé côté serveur à partir de la session et des adhésions, jamais à partir d'une valeur libre fournie par le navigateur.
3. Les références vers d'autres objets deviennent des clés étrangères lorsque l'identifiant est fiable. Les anciens champs texte (par exemple `client: "Dupont"`) sont conservés dans le payload historique et résolus avec prudence.
4. Les champs non encore cartographiés ne sont pas supprimés : le JSON historique complet est conservé pendant la migration dans `legacy_payload_json`. Cette colonne transitoire ne remplace pas le modèle relationnel.
5. Les dates, montants, statuts et devises seront normalisés avec des types explicites. Les montants financiers sont stockés en centimes entiers ou en décimal exact, jamais en flottant binaire.
6. L'import est idempotent : rejouer le même fichier ne crée pas de doublons.
7. Les données de démonstration explicitement marquées `exemple` ne deviennent pas des données métier réelles.

## 2. Stockages locaux observés

| Source | Données | Destination envisagée |
|---|---|---|
| `artisania.v1` | Entreprise, tarifs, devis | `company_settings`, `price_items`, `quotes`, `quote_lines` |
| `artisania.business.v2` | CRM et activité | Tables métier normalisées |
| `artisania.purchases.v5.1` | Listes et commandes d'achat | `purchase_lists`, `purchase_orders`, lignes associées |
| `artisania.communication.v5.2` | Historique et modèles de communication | `communications`, `communication_templates` |
| `artisania.bank.v5.3` | Transactions et rapprochements | `bank_transactions` |
| `artisania.contact-agent.v6` | Demandes et configuration agent | `inbound_requests`, `widget_settings` |
| IndexedDB `artisania.documents.v4` | Documents et corbeille | `documents`, stockage privé des binaires |
| `artisania.brain.memory.v1` | Entités et liens de mémoire | `brain_entities`, `brain_links` (à concevoir séparément) |

Les clés V5 peuvent recopier des éléments présents dans le payload V2. Une seule source de vérité doit être choisie par collection lors de l'import.

## 3. Entreprise et devis — V1

### Paramètres entreprise

Le code initialise les propriétés suivantes dans `company` :
- `nom`, `forme`, `siren`, `rcs`, `capital`
- `adresse`, `tel`, `email`
- `tvaIntra`, `franchiseTva`, `zone`
- `assureur`, `police`, `rcpro`, `mediateur`
- `validite`, `acompte`, `paiement`

Destination : paramètres de l'entreprise, séparés de l'identité utilisateur et tenant-scoped.

### Tarifs

Le code initialise des entrées `prices[]` avec :
- `id`, `cat`, `label`, `unit`, `pu`, `verified`

Destination : `price_items`, avec montant exact, unité et indicateur/date de vérification.

### Devis

La structure observée comprend notamment :
- Identité et cycle : `id`, `num`, `date`, `statut`, `sentAt`
- Client imbriqué : `client.nom`, `client.adresse`, `client.tel`, `client.email`
- Chantier imbriqué : `chantier.titre`
- Prévision : `debut`, `duree`
- Conditions : `tva.taux`, `tva.raison`, `validite`, `acompte`, `horsEtab`
- Texte et préparation : `notes`, `texte`, `questions`, `prep.materiaux[]`, `prep.outillage[]`, `prep.etapes[]`, `prep.points[]`, `prep.manquants[]`
- Démonstration : `exemple`, `source`
- Lignes : `id`, `cat`, `designation`, `qte`, `unite`, `pu`, `prixId`, `indicatif`, `note`

Destination envisagée : `quotes` et `quote_lines`, liées à un client et éventuellement un chantier. Les lignes gardent leur libellé et prix au moment de l'établissement du devis, même si le catalogue évolue ensuite. Le payload original est conservé à l'import.

Important : le code contient des devis d'exemple. Tout devis marqué `exemple: true` ou dont le client est explicitement étiqueté exemple doit être exclu de l'import réel, sauf décision contraire de l'utilisateur après prévisualisation.

## 4. CRM — V2

Le formulaire métier actuel expose ces champs :

| Collection | Champs métier observés |
|---|---|
| `clients` | `name`, `address`, `phone`, `email`, `notes` |
| `prospects` | `name`, `phone`, `email`, `origin`, `need`, `status`, `nextDate`, `notes` |
| `jobs` | `title`, `client`, `clientId`, `address`, `status`, `start`, `end`, `notes` |
| `tasks` | `title`, `date`, `priority`, `status`, `client`, `clientId`, `job`, `jobId`, `notes`, `actions[]` |
| `events` | `title`, `date`, `time`, `place`, `client`, `clientId`, `job`, `jobId`, `notes` |
| `notes` | `title`, `date`, `client`, `clientId`, `job`, `jobId`, `content` |
| `invoices` | `number`, `client`, `clientId`, `invoiceDate`, `dueDate`, `amount`, `status`, `notes`, ainsi que les champs de paiement présents dans certaines fiches (`payments[]`, `paidAmount`) |
| `expenses` | `title`, `supplier`, `date`, `category`, `amount`, `status`, `notes` |
| `suppliers` | `name`, `category`, `contact`, `phone`, `email`, `website`, `terms`, `notes` |
| `materials` | `name`, `reference`, `category`, `unit`, `price`, `supplier`, `updated`, `notes` |

Les identifiants `clientId` et `jobId` sont des liens explicites lorsqu'ils existent. Les anciens liens uniquement textuels doivent être conservés et signalés dans la prévisualisation s'ils ne peuvent pas être résolus sans ambiguïté.

### Actions de tâches

Une tâche peut contenir `actions[]`, chaque action comprenant :
- `id`, `title`, `date`, `time`, `status`

Destination : table `task_actions` avec relation à la tâche. Les tâches et leurs actions ne doivent pas être séparées lors d'un export ou d'une migration.

## 5. Achats et catalogue — V5.1

### Listes de besoins

Champs observés :
- `id`, `title`, `jobId`, `jobTitle`, `lines[]`, `notes`, `updatedAt`
- Les valeurs par défaut comportent également `status` et `createdAt`.

### Commandes fournisseur

Champs observés :
- `id`, `number`, `supplierName`, `jobId`, `jobTitle`, `date`, `status`, `lines[]`, `notes`, `listId`, `updatedAt`

Chaque ligne d'achat peut contenir :
- `id`, `materialId`, `title`, `reference`, `unit`, `quantity`, `unitPrice`, `supplier`, `receivedQuantity`, `note`

Les relations fournisseur et chantier sont actuellement en partie stockées sous forme de noms. Le schéma cloud doit ajouter des identifiants relationnels sans supprimer les libellés historiques.

## 6. Communications et relances — V5.2

Historique d'échanges :
- `id`, `personId`, `personName`, `type`, `date`, `subject`, `body`, `follow`, `done`, `taskId` lorsqu'une tâche de rappel est créée.

Types présents dans l'interface : E-mail, SMS, Appel, Rendez-vous, Autre. Les messages sont des notes/brouillons : l'application ne les envoie pas automatiquement.

Modèles :
- `id`, `name`, `subject`, `body`

Destination : tables séparées, liées au contact (client ou prospect) et à la tâche éventuelle. Il faut préserver le texte exact et l'état de suivi.

## 7. Transactions bancaires importées — V5.3

Les mouvements CSV sont des données importées, pas une connexion bancaire directe.

Champs observés :
- `id` (généré à l'édition), `date`, `description`, `amount`, `category`, `status`
- Rapprochement : `linkType`, `linkId`
- Complément : `notes`, `fingerprint`

`linkType` vaut notamment `expense` ou `invoice`. La destination utilise des clés étrangères explicites vers une dépense ou une facture, tout en conservant la référence source. Ne pas importer de coordonnées bancaires, IBAN ou identifiants de connexion : le code inspecté ne montre pas de connexion bancaire en ligne.

## 8. Agent de contact — V6

Une demande saisie dans l'agent contient :
- `id`, `name`, `phone`, `email`, `city`, `address`
- `source`, `subject`, `availability`, `message`
- `date`, `createdAt`, `priority`, `status`, `note`, `reply`
- Relations ajoutées lors du rapprochement CRM : `clientId`, `clientName`, `prospectId`, `crmStatus`

Les paramètres de l'agent comprennent `businessName`, `welcome`, `ack`.

L'agent actuel est local : il ne s'agit pas encore du widget public installé sur un site externe. Le futur widget doit créer une demande côté serveur avec une installation publique identifiée, validation anti-spam et domaine autorisé. Aucun secret privé ne doit être placé dans son code embarqué.

## 9. Documents et corbeille — V4

La base IndexedDB `artisania.documents.v4` possède deux magasins : `docs` et `trash`.

Champs de document observés :
- `id`, `name`, `mime`, `size`, `blob`, `sha`
- Classement : `category`, `docDate`
- Relations : `clientId`, `jobId`, `supplierId`
- Références : `clientName`, `jobName`, `supplierName`, `invoiceNumber`
- Comptabilité et suivi : `amount`, `notes`, `createdAt`, `updatedAt`
- Corbeille : `deletedAt`

Les fichiers peuvent atteindre 25 Mo dans la version locale. Le binaire `blob` ne doit pas être stocké dans une colonne SQL JSON : il sera stocké dans un stockage objet privé, avec ses métadonnées en base. Les documents en corbeille restent récupérables jusqu'à une durée de conservation définie. Les empreintes SHA-256 servent à détecter les doublons, pas à remplacer l'identifiant du document.

## 10. Mémoire structurée — V3

Le module de mémoire local possède :
- `version`, `entities[]`, `updatedAt`
- Entité : `id`, `type`, `sourceId`, `data`, `createdAt`, `updatedAt`, `source`, `confidence`, `links[]`, `status`
- Lien : type et identifiant d'une autre entité.

La mémoire est un index de contexte dérivé de données métier, pas une copie de référence. Elle doit être reconstruisible depuis les tables métier et ne doit pas devenir une seconde source de vérité. Les données structurées de référence restent les clients, chantiers, tâches, etc.

## 11. Relations cibles

- Un tenant possède plusieurs membres, clients, prospects, chantiers, tâches, devis, factures, documents et demandes entrantes.
- Un client peut être relié à plusieurs chantiers, tâches, rendez-vous, notes, devis, factures, communications et demandes de contact.
- Un chantier peut être relié à un client, à des tâches, rendez-vous, notes, devis et commandes.
- Une tâche possède plusieurs actions.
- Un devis possède plusieurs lignes et peut être associé à un client et un chantier.
- Une facture peut posséder plusieurs paiements et être rapprochée d'une transaction bancaire.
- Une commande fournisseur possède plusieurs lignes et peut provenir d'une liste de besoins.
- Un document peut être associé à un client, un chantier, un fournisseur et/ou une facture.
- Une demande entrante peut être liée à un client existant ou à un prospect créé à partir de cette demande, jamais aux deux sans règle explicite.

## 12. Prochain travail avant la migration SQL

1. Examiner les champs de sauvegarde/import et les versions exactes des exports.
2. Définir les contraintes, index et règles de suppression (soft delete ou archivage).
3. Définir les règles de résolution des anciens liens texte vers des IDs.
4. Construire un jeu de données fictif couvrant les cas simples, les doublons et les liens orphelins.
5. Créer un schéma D1 versionné avec tables plateforme et métier.
6. Tester l'isolation de deux tenants avant d'y connecter un module réel.

## 13. Limites de cet inventaire

Cet inventaire décrit les propriétés explicitement observées dans les formulaires et chemins de sauvegarde consultés. Certaines collections acceptent des champs historiques ou ajoutés par d'autres versions. C'est pour cela que le payload original complet doit être conservé durant la première migration et que le schéma ne doit pas jeter silencieusement les champs inconnus.


## 14. Convertisseur V1–V6 vers le modèle V7

Le module \`app-v7/migration-normalizer-v1-v6.js\` est un convertisseur pur, séparé de l'interface et de l'API. Il produit un plan intermédiaire sans \`tenant_id\` ni identifiant cible. Chaque enregistrement porte son identifiant historique, sa source et le JSON historique d'origine. Les références relationnelles restent des identifiants historiques jusqu'à la future résolution serveur.

Le plan couvre les collections métier et les sous-collections connues : actions de tâches, lignes de devis, paiements, lignes de listes et commandes d'achat, communications, demandes entrantes, documents et mémoire structurée. Les paramètres de l'agent V6 sont conservés séparément pour pouvoir configurer la future installation du widget. Les liens de mémoire sont préparés séparément des entités.

Les montants sont convertis en centimes entiers ; les formats français usuels sont reconnus. Les dates impossibles, identifiants absents, champs requis manquants et références non résolues sont signalés. Aucun lien n'est automatiquement déduit d'un simple nom. Les devis d'exemple sont exclus du plan actif et listés dans les éléments exclus.

Le plan reste local et temporaire. Il ne constitue pas encore un import : la table \`migration_id_map\`, l'API d'import en lots, les sauvegardes côté cible, la reprise après interruption et le stockage objet privé des fichiers restent à construire.
