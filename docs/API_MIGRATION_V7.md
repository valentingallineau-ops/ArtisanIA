# API de migration V1–V6 — V7

## État de l'implémentation

Cette première tranche expose uniquement le cycle de vie d'un **aperçu de migration**. Elle ne reçoit aucun enregistrement métier et ne transfère aucun document.

Les routes sont réservées aux rôles d'entreprise `owner` et `admin`. L'appartenance au tenant est contrôlée côté serveur avant toute lecture ou écriture.

## Routes disponibles

| Méthode | Route | Fonction |
|---|---|---|
| GET | `/api/v1/tenants/:tenantId/import-jobs` | Lister les aperçus de migration |
| POST | `/api/v1/tenants/:tenantId/import-jobs` | Enregistrer un aperçu |
| GET | `/api/v1/tenants/:tenantId/import-jobs/:jobId` | Consulter un aperçu |
| POST | `/api/v1/tenants/:tenantId/import-jobs/:jobId/cancel` | Annuler un aperçu encore en attente |

## Création d'un aperçu

La requête accepte seulement :

- `source_format` et `source_version` ;
- un manifeste résumé avec empreinte SHA-256 du plan, compteurs par collection, nombre de sources, documents et fichiers binaires, erreurs, avertissements, conflits de sources et exemples exclus ;
- les indicateurs `ready_for_import` et `requires_review`.

Le manifeste est validé par liste blanche et limité à 12 Ko. Aucun client, nom, adresse, message, devis, facture, note, document ou autre contenu métier ne doit être envoyé dans cette requête. Le serveur stocke uniquement les compteurs et l'empreinte dans `import_jobs`, puis écrit un événement d'audit.

## Annulation

Seul un job au statut `preview` peut être annulé. La mise à jour est conditionnée par le statut courant afin d'éviter une transition concurrente.

## Ce qui reste volontairement fermé

- Aucune route de confirmation ou d'exécution n'est encore exposée.
- Aucun lot métier n'est accepté par l'API.
- Aucune correspondance d'identifiants cloud n'est créée.
- Aucun document n'est téléversé.
- Aucun statut `running` ou `completed` ne peut être atteint par cette tranche.

La prochaine tranche devra ajouter la confirmation explicite liée à l'empreinte du plan, puis l'ingestion par lots idempotents, la reprise après interruption, les contrôles de relations côté serveur et le stockage privé des fichiers avant d'autoriser une migration réelle.
