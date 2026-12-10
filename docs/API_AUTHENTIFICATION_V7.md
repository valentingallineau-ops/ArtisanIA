# ArtisanIA V7 — API et authentification

Date : 3 décembre 2026  
Branche : `platform/v7-cloud-foundation`  
Statut : socle d'authentification connecté à une D1 locale ; aucun service distant utilisé.

## 1. Choix technique vérifié

Better Auth prend officiellement en charge Cloudflare D1 comme base de données native. Le Worker reçoit le binding D1 et construit une instance Better Auth par requête. Le secret reste côté serveur.

Les migrations Better Auth sont exécutées avec son utilitaire officiel `getMigrations`, dans un Worker de migration séparé, uniquement destiné au développement local. Cette méthode est documentée pour les environnements Cloudflare Workers où le CLI de migration n'est pas directement disponible.

Références :
- Better Auth, prise en charge native de D1 : https://better-auth.com/blog/1-5
- Better Auth, migrations programmatiques et schéma : https://better-auth.com/docs/concepts/database
- Better Auth, configuration Cloudflare : https://better-auth.com/docs/guides/cloudflare
- Cloudflare, développement local : https://developers.cloudflare.com/workers/local-development/
- Cloudflare, données locales : https://developers.cloudflare.com/workers/local-development/local-data/

## 2. Fichiers principaux

- `backend/worker/src/index.js` : routage API, réponses JSON, CORS à liste blanche, limites de taille des requêtes, état de santé et routes privées.
- `backend/worker/src/auth.js` : instance Better Auth par requête, D1, secret, email/mot de passe et vérification d'adresse email exigée.
- `backend/worker/src/migrate-auth.js` : Worker distinct pour appliquer le schéma Better Auth pendant les tests locaux ; il refuse toute exécution si `APP_ENV` n'est pas `local` et exige un jeton local.
- `wrangler.jsonc` : configuration du Worker API et de la D1 locale.
- `wrangler.auth-migrate.jsonc` : configuration du Worker de migration local, relié à la même D1 simulée.
- `wrangler.auth-test.jsonc` : configuration de test isolée ; elle seule autorise temporairement les inscriptions dans la D1 locale.
- `.dev.vars.example` : modèle de variables locales. Le vrai fichier `.dev.vars` est ignoré par Git.
- `tests/api-worker.test.mjs` : tests unitaires du routage, de la fermeture par défaut et de CORS.
- `tests/auth-d1-integration.mjs` : test de bout en bout local de la migration D1 et du routage Better Auth.

## 3. Première API métier cloisonnée

Les premières routes de données sont reliées à l'authentification :

- `GET /api/v1/me` : profil de l'utilisateur et entreprises auxquelles il appartient.
- `GET /api/v1/tenants` : liste des entreprises accessibles par la session.
- `POST /api/v1/tenants` : création d'une entreprise, adhésion propriétaire et forfait gratuit dans une seule opération D1.
- `GET /api/v1/tenants/:tenantId` : détails d'une entreprise seulement pour un membre actif.
- `GET /api/v1/tenants` : renvoie uniquement les entreprises actives auxquelles l'utilisateur appartient, avec le rôle, l'offre et l'état d'abonnement associés. Le détail d'une entreprise est également disponible via `GET /api/v1/tenants/:tenantId`.
- `GET /api/v1/tenants/:tenantId/members` : liste les membres de l'entreprise après vérification de l'adhésion active.
- `PATCH /api/v1/tenants/:tenantId/members` : modifie le rôle (`member` ou `admin`) et l'état d'accès (`active` ou `suspended`) d'un membre existant. Seul le propriétaire peut gérer les accès ; son propre compte est protégé et chaque changement est audité.
- `GET /api/v1/tenants/:tenantId/company-settings` : lit le profil professionnel de l'entreprise après vérification de l'adhésion active.
- `PATCH /api/v1/tenants/:tenantId/company-settings` : met à jour les champs autorisés du profil (coordonnées, identifiants légaux, TVA, assurance, paramètres de devis). Seuls les rôles `owner` et `admin` peuvent écrire ; les champs numériques sont bornés et chaque modification est auditée.
- `GET /api/v1/tenants/:tenantId/documents` : liste les métadonnées des documents actifs (maximum 500), après vérification de l'adhésion active. Les clés d'objets R2 ne sont jamais renvoyées.
- `GET /api/v1/tenants/:tenantId/documents/:documentId/content` : téléchargement en pièce jointe d'un document stocké, après contrôle tenant-scoped. Réponse privée sans cache et sans URL publique.
- `GET /api/v1/tenants/:tenantId/clients` : liste des clients de cette entreprise.
- `POST /api/v1/tenants/:tenantId/clients` : ajout d'un client et journalisation de l'action.
- `PATCH` et `DELETE /api/v1/tenants/:tenantId/clients/:clientId` : modification et archivage logique (sans suppression physique).
- `POST /api/v1/tenants/:tenantId/prospects/:prospectId/convert` : conversion atomique en client, conservation des coordonnées et de la demande initiale, archivage du prospect et journalisation.
- `GET`, `POST` et `PATCH /api/v1/tenants/:tenantId/jobs` (PATCH sur un identifiant de chantier).
- `GET`, `POST` et `PATCH /api/v1/tenants/:tenantId/tasks` (PATCH sur un identifiant de tâche).
- `GET`, `POST` et `PATCH /api/v1/tenants/:tenantId/suppliers` : fournisseurs (PATCH sur un identifiant).
- `GET`, `POST` et `PATCH /api/v1/tenants/:tenantId/invoices` : factures avec montants en centimes et lien client vérifié (PATCH sur un identifiant).
- `GET`, `POST` et `PATCH /api/v1/tenants/:tenantId/expenses` : dépenses avec montants en centimes et lien fournisseur vérifié (PATCH sur un identifiant).
- `GET`, `POST` et `PATCH /api/v1/tenants/:tenantId/inbound-requests` : boîte de réception centralisée, mise à jour des statuts/notes et rattachement contrôlé à un client ou prospect (PATCH sur un identifiant de demande).
- `GET`, `POST` et `PATCH /api/v1/tenants/:tenantId/communications` : historique des échanges et relances commerciales (PATCH sur un identifiant).
- `GET`, `POST` et `PATCH /api/v1/tenants/:tenantId/calendar-events` : événements et rendez-vous liés aux clients ou chantiers (PATCH sur un identifiant).
- `GET /api/v1/tenants/:tenantId/prospects` : liste des prospects de cette entreprise.
- `POST /api/v1/tenants/:tenantId/prospects` : ajout d'un prospect et journalisation de l'action.
- `PATCH /api/v1/tenants/:tenantId/prospects/:prospectId` : mise à jour contrôlée des coordonnées, du besoin, du statut et de la prochaine relance.

Les routes métier recherchent systématiquement une adhésion active entre l'utilisateur connecté et l'entreprise demandée. Un utilisateur d'une autre entreprise reçoit une réponse 404 et ne peut ni lire ni créer de données dans cette entreprise. Les champs sont validés, les corps JSON sont limités en taille et les écritures métier + journal d'audit sont regroupées dans un batch D1. Un chantier ne peut pas changer de client tant que des tâches y sont rattachées, afin d'éviter les liens incohérents. Les modifications de prospect utilisent une liste blanche de champs, vérifient l'appartenance à l'entreprise et sont également journalisées.

Ces routes constituent la première tranche technique de synchronisation CRM ; elles ne sont pas encore reliées à l'interface V6 et ne remplacent pas encore les données locales.

## 4. Sécurité par défaut

- Les inscriptions publiques restent désactivées (`AUTH_SIGNUPS_ENABLED=false`).
- L'email doit être vérifié avant qu'un compte puisse utiliser le parcours normal de connexion.
- Sans D1 et secret d'authentification valides, les routes privées restent fermées.
- Le Worker de migration est séparé du Worker API ; il est réservé au mode local et protégé par un jeton local.
- Les routes métier ne font jamais confiance à un identifiant d'entreprise transmis par le navigateur.
- La création d'une entreprise, lorsqu'elle sera activée derrière une session valide, dérive l'identifiant utilisateur de la session et crée ensemble l'entreprise, l'adhésion propriétaire, le forfait gratuit et l'événement d'audit.
- Le navigateur ne reçoit jamais de clé d'administration ou de secret serveur.
- Les origines CORS sont limitées aux domaines ArtisanIA prévus et aux hôtes locaux.
- Le widget sur des sites tiers aura un endpoint public distinct avec validation d'origine, anti-spam et limites propres.

## 5. Ce qui n'est pas encore activé

- Aucun compte utilisateur ne peut encore être créé publiquement.
- L'envoi réel des emails de vérification et de récupération n'est pas configuré. Le test local capture les liens de vérification dans la sortie du Worker, sans envoyer de message.
- Aucun domaine, Worker distant ou D1 distant n'a été créé.
- Aucun module métier existant n'est encore synchronisé avec le cloud.
- Aucun paiement, abonnement payant ou moyen de paiement n'est intégré.
- La liste CORS et les domaines sont des cibles de conception à confirmer.

## 6. Tests locaux automatisés

La CI réalise maintenant les étapes suivantes sur une D1 simulée locale :

1. Appliquer les migrations métier V7 `0001` et `0002`.
2. Démarrer le Worker de migration isolé.
3. Appliquer le schéma Better Auth avec `getMigrations`.
4. Relancer la migration et vérifier qu'elle est idempotente (aucune table ou colonne recréée).
5. Démarrer le Worker API sur la même D1 locale.
6. Dans une configuration locale dédiée, créer deux comptes de test, vérifier les emails via une boîte de test locale, bloquer la connexion avant vérification, puis vérifier la connexion et les cookies de session.
7. Créer deux entreprises distinctes et vérifier que chaque compte ne voit que sa propre entreprise.
8. Vérifier la déconnexion, le refus des routes privées sans session et le maintien du blocage des inscriptions dans la configuration API normale.\n9. Créer un client dans l'entreprise A et prouver que l'entreprise B ne peut ni le lire ni écrire dans A.
10. Créer et modifier un prospect dans l'entreprise A et prouver que l'entreprise B ne peut ni le lire, ni le créer, ni le modifier.

Les identifiants utilisés dans la CI sont temporaires et propres aux tests. Aucun secret réel ni compte cloud n'est nécessaire.

## 7. Étape suivante

Le parcours de session, la vérification email locale, la création d'entreprise, l'isolation multi-entreprises et la déconnexion sont désormais couverts par le test local automatisé. La suite est de renforcer les droits par rôle, l'accès aux données métier et la gestion des migrations de données V1–V6. Les routes de lecture, création et mise à jour des prospects, ainsi que la lecture, création et mise à jour des chantiers et tâches, sont ajoutées et restent à valider par la CI. Un fournisseur d'email réel sera configuré seulement lorsque le parcours d'inscription sera prêt.

## 8. Action utilisateur

Aucune action utilisateur n'est requise maintenant. Ne pas créer de compte Cloudflare, ne pas déployer, ne pas saisir de moyen de paiement et ne pas activer les inscriptions. Le premier moment où une action sera demandée sera annoncé explicitement avec son utilité, son coût éventuel et les étapes exactes.
