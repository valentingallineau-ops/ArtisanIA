# ArtisanIA — Architecture de la plateforme cloud (V7)

## Décision de départ

La V7 fait évoluer ArtisanIA d'une PWA statique mono-navigateur vers une plateforme SaaS multi-entreprises. La production actuelle sur GitHub Pages et les données locales V1–V6 restent intactes pendant toute la construction.

La première livraison est une fondation testable, pas une migration forcée des utilisateurs.

## Espaces et domaines cibles

- Site public : `artisania.fr` — présentation, documentation, inscription.
- Application artisan : `app.artisania.fr` — espace de travail connecté.
- Administration : `admin.artisania.fr` — console privée réservée au rôle plateforme.
- API : `api.artisania.fr` — authentification, données métier, widget public et opérations serveur.

Les noms de domaines sont des cibles d'architecture ; leur disponibilité et leur configuration DNS/HTTPS devront être confirmées avant mise en production.

## Architecture logique

1. Frontends distincts (site public, application, administration, widget).
2. API serveur : validation des entrées, autorisations, règles métier et journalisation.
3. Authentification : comptes utilisateurs, sessions, récupération de compte et MFA obligatoire pour l'administration.
4. Base relationnelle : PostgreSQL recommandé pour les données structurées et les relations métier.
5. Stockage privé de fichiers : documents d'entreprise isolés, URLs temporaires signées.
6. Tâches asynchrones : emails, notifications, sauvegardes et traitements différés.
7. Observabilité : journaux sans secrets, suivi des erreurs, alertes et audit des actions sensibles.

Le fournisseur technique n'est pas figé dans cette décision. Supabase (PostgreSQL, Auth et Storage) est une option de prototype à évaluer pour son coût initial et ses garanties ; le code applicatif doit rester derrière une couche d'accès/API pour limiter la dépendance au fournisseur. Aucun secret serveur ne doit être placé dans le JavaScript livré au navigateur.

## Isolation multi-entreprises (règle fondamentale)

- Chaque entreprise possède un identifiant immuable `tenant_id`.
- Les données métier (clients, prospects, chantiers, tâches, factures, documents, demandes entrantes, paramètres) sont rattachées à un tenant.
- L'API déduit les droits du compte authentifié ; elle ne fait jamais confiance à un `tenant_id` fourni librement par le navigateur.
- Chaque lecture, création, modification, suppression, recherche, export et téléchargement vérifie l'appartenance au tenant.
- La base applique une défense en profondeur (politiques PostgreSQL/RLS ou mécanisme équivalent).
- Les rôles plateforme sont séparés des rôles entreprise. L'accès administrateur ne donne pas implicitement accès au contenu privé des entreprises ; tout accès de support doit être autorisé, limité et journalisé.
- Des tests automatisés tenteront systématiquement de lire/modifier les données d'un autre tenant.

## Modèle de données initial

- `users` : identité d'authentification.
- `tenants` : entreprise, état du compte et paramètres.
- `memberships` : relation utilisateur/entreprise et rôle (propriétaire, administrateur, collaborateur).
- `platform_roles` : rôles plateforme distincts (administrateur, support).
- Tables métier existantes : clients, prospects, chantiers, tâches, devis, factures, dépenses, fournisseurs, documents et demandes de contact, toutes rattachées à un tenant.
- `subscriptions` et `plans` : structure préparée, sans paiement obligatoire au lancement.
- `audit_events` : actions sensibles (connexion, changement de rôle, suspension, export, accès support).
- `widget_installations` : identifiant public non secret, domaines autorisés, configuration et état.
- `inbound_requests` : demandes du widget, avec statut, horodatage, consentement et tenant cible.

Les données personnelles seront limitées au nécessaire. Les durées de conservation, consentements, droits d'accès/export/suppression et obligations RGPD devront être définis avant l'ouverture publique.

## Agent de contact et widget public

- Le widget est servi comme un composant public distinct de l'application artisan.
- Chaque installation est associée à un tenant et à une liste d'origines autorisées.
- Les demandes sont validées côté serveur, protégées contre le spam et les abus (limites de débit, validation, honeypot ou CAPTCHA adaptatif).
- Le widget ne reçoit jamais de clé privée ni de jeton donnant accès au compte artisan.
- Le serveur crée une demande dans la boîte de réception du bon tenant ; l'application artisan la récupère après authentification.
- L'accusé de réception reste un brouillon ou un message explicitement configuré et validé ; aucune promesse d'envoi automatique sans consentement et configuration.
- Les appels téléphoniques et emails automatiques seront des intégrations ultérieures, avec fournisseurs et consentements adaptés.

## Migration des données V1–V6

1. Inventorier les schémas réellement utilisés dans le stockage local.
2. Définir un format d'export/import versionné et documenté.
3. Prévisualiser les données, détecter les incohérences et doublons, demander confirmation.
4. Importer dans un tenant de destination en transaction, avec rapport de résultat.
5. Vérifier les totaux et relations, puis conserver une sauvegarde locale exportable.
6. Ne jamais effacer automatiquement les données locales après import.

La migration sera facultative, testée sur des jeux de données fictifs, et proposée à l'artisan au moment de la connexion de son espace.

## Sécurité et exploitation minimales avant bêta

- HTTPS partout, cookies de session sécurisés ou mécanisme équivalent.
- Protection CSRF selon le mode d'authentification, validation serveur et politique CORS stricte.
- Limitation de débit sur inscription, connexion, récupération de compte et widget.
- Vérification d'email, récupération de compte sécurisée et MFA pour les administrateurs.
- Secrets uniquement dans les variables d'environnement/gestionnaire de secrets.
- Sauvegardes automatiques chiffrées et tests réguliers de restauration.
- Journaux d'audit et procédure de suspension/révocation.
- Tests d'isolation entre tenants et tests de contrôle d'accès sur chaque endpoint.
- Politique de confidentialité, mentions légales, CGU et processus RGPD avant ouverture publique.

## Phasage de réalisation

### Phase 0 — cadrage et inventaire
- Cartographier les modules, structures de données, sauvegardes et dépendances V1–V6.
- Choisir l'hébergement après comparaison des coûts, limites du gratuit, localisation des données, sauvegardes et réversibilité.
- Définir le modèle de menace et le schéma multi-tenant.

### Phase 1 — socle serveur
- API, base de données, authentification, entreprises, memberships et rôles.
- Tests d'isolation multi-tenant et environnement de préproduction.

### Phase 2 — espace artisan connecté
- Connexion/déconnexion, création d'entreprise, invitations et profil.
- Synchronisation d'un premier module pilote, puis migration progressive des modules restants.

### Phase 3 — console d'administration
- Gestion des comptes, états, offres et abonnements.
- Actions sensibles protégées, journalisées et limitées au rôle plateforme.

### Phase 4 — widget et agent de contact connecté
- Installation guidée, domaines autorisés, réception sécurisée et notifications.
- Test de bout en bout sur plusieurs entreprises fictives.

### Phase 5 — bêta privée et mise en production
- Tests de sécurité, sauvegarde/restauration, performance, conformité et support.
- Bêta sur invitation, puis ouverture progressive.
- La production GitHub Pages actuelle n'est remplacée qu'après validation explicite.

## Critères d'acceptation

- Deux entreprises de test ne peuvent jamais consulter ni modifier les données l'une de l'autre.
- Un même utilisateur retrouve les mêmes données depuis plusieurs appareils.
- Une demande widget arrive uniquement dans la boîte de réception du bon artisan.
- Un administrateur plateforme peut gérer les comptes sans contourner les règles d'accès aux données métier.
- Une sauvegarde peut être restaurée et un export utilisateur peut être produit.
- Les données locales V1–V6 peuvent être importées sans perte et sans suppression automatique de la source.
- Aucun déploiement sur le site public existant sans validation explicite.

## État

Document de cadrage initial. Aucune base de données, aucun compte réel, aucun paiement et aucun transfert de données client ne sont activés par ce commit.
