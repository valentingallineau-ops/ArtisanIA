# ArtisanIA V1–V6 — inventaire des données avant migration cloud

Date de l'inventaire : 3 décembre 2026  
Branche de référence inspectée : `feature/v6-agent-contact`

Ce document décrit les structures observées dans le code source. Il ne constitue pas encore une migration et ne lit aucune donnée personnelle enregistrée dans le navigateur d'un utilisateur.

## 1. Stockages locaux repérés

| Clé / base | Technologie | Contenu observé | Traitement cible |
|---|---|---|---|
| `artisania.v1` | localStorage | Paramètres entreprise, tarifs, devis et séquence de numérotation | Import versionné, conserver le format et les identifiants de devis |
| `artisania.business.v2` | localStorage | CRM : clients, prospects, chantiers, tâches, fournisseurs, matériaux, planning, notes, factures, dépenses, communications et mouvements bancaires ; listes/commandes d'achat | Tables relationnelles tenant-scoped |
| `artisania.purchases.v5.1` | localStorage | Listes d'achat et commandes (avec recopie dans le payload V2) | Dédupliquer à l'import et préserver les liens |
| `artisania.communication.v5.2` | localStorage | Historique de communications et modèles | Tables de communications et modèles |
| `artisania.bank.v5.3` | localStorage | Transactions importées depuis CSV et rapprochements | Table de transactions, sans identifiants bancaires |
| `artisania.contact-agent.v6` | localStorage | Demandes, paramètres et état de l'agent de contact | Demandes entrantes et configuration de widget séparées |
| `artisania.documents.v4` | IndexedDB | Magasin `docs` et corbeille `trash`, avec fichiers et métadonnées | Métadonnées en base, binaires en stockage objet privé |
| `artisania.test` | localStorage | Clé temporaire de test de disponibilité du stockage | Ne pas migrer |

Les clés V5.1, V5.2 et V5.3 peuvent contenir des copies de données également présentes dans `artisania.business.v2`. L'import devra établir une source de vérité et appliquer des règles d'idempotence afin de ne pas créer de doublons.

## 2. Schéma métier V1 — devis et paramètres

Le modèle `artisania.v1` utilise `v: 1` et comprend :
- `seq` : séquence de numérotation.
- `company` : identité et coordonnées de l'entreprise, informations administratives et paramètres de devis (forme, SIREN, adresse, téléphone, email, TVA, assurance, médiateur, validité, acompte, conditions de paiement).
- `prices` : identifiant, catégorie, libellé, unité, prix unitaire et indicateur de vérification.
- `quotes` : numéro, date, statut, client, chantier, lignes, TVA, validité, acompte, notes, préparation et informations associées.

Le code initialise aussi des devis d'exemple. L'import devra distinguer les exemples des données réelles et ne pas importer les enregistrements explicitement marqués comme exemples.

## 3. Schéma CRM V2

Le payload `artisania.business.v2` utilise `version: 2` et les collections suivantes :
- `clients`
- `prospects`
- `jobs`
- `tasks`
- `suppliers`
- `materials`
- `events`
- `notes`
- `invoices`
- `expenses`
- `communications`
- `communicationTemplates`
- `bankTransactions`
- `purchaseLists`
- `purchaseOrders`

Chaque collection contient des objets métier dont les champs évoluent selon les modules. Le modèle cloud devra commencer par une cartographie détaillée des propriétés réellement utilisées avant de fixer les colonnes, contraintes et relations. Les identifiants existants doivent être conservés comme `legacy_id` pour permettre de reconstruire les liens et de rendre l'import idempotent.

## 4. Données de l'agent V6

La clé `artisania.contact-agent.v6` contient :
- `version: 1`
- `requests[]`
- `settings` avec nom d'entreprise, message d'accueil et accusé de réception.

Une demande peut contenir des coordonnées, un message, une priorité, un statut, des notes et des références CRM (client ou prospect). La migration devra conserver les relations et éviter de transformer une demande en doublon de prospect.

## 5. Documents V4

La base IndexedDB `artisania.documents.v4` comporte deux magasins :
- `docs`, clé primaire `id`.
- `trash`, clé primaire `id`.

Les originaux peuvent être volumineux (limite applicative observée : 25 Mo par fichier). La future architecture ne doit pas placer les binaires dans des colonnes JSON ou dans le navigateur : stockage objet privé, métadonnées en base, contrôles d'accès tenant-scoped et URLs temporaires sont à prévoir. Les éléments de corbeille doivent rester récupérables pendant la période de conservation définie.

## 6. Principes de migration à implémenter

1. Export local sans modification des données sources.
2. Manifest de sauvegarde avec version de schéma, date, nombre d'éléments par collection et empreintes des fichiers.
3. Prévisualisation de l'import et rapport des données ignorées (exemples), doublons potentiels et références orphelines.
4. Mapping explicite des anciens identifiants vers les identifiants cloud.
5. Import transactionnel par entreprise, avec reprise idempotente après interruption.
6. Vérification des relations client–chantier–tâche–devis–facture–document.
7. Comparaison des nombres d'enregistrements et possibilité d'exporter à nouveau depuis le cloud.
8. Aucun effacement automatique du localStorage ou d'IndexedDB après import.
9. Validation par l'utilisateur avant toute bascule vers le cloud comme source principale.

## 7. Travaux encore nécessaires pour terminer l'inventaire

- Dresser la liste des propriétés et relations réellement lues/écrites pour chaque collection.
- Examiner les formats d'export/import existants et les compatibilités ascendantes.
- Identifier les fichiers liés à des documents et leurs métadonnées exactes.
- Établir des jeux de tests anonymes couvrant les cas réels et les données incohérentes.
- Définir la stratégie de conservation, export et suppression conformément aux obligations applicables.

## Conclusion

L'application a plusieurs stockages locaux et des copies redondantes entre modules. La migration ne doit donc pas être une simple copie brute de clés navigateur. Elle doit être un processus explicite, versionné, vérifiable, transactionnel et réversible.
