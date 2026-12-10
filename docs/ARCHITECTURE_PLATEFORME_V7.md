# ArtisanIA — architecture de la plateforme SaaS (V7)

Date de révision : 10 décembre 2026  
Branche : `platform/v7-cloud-foundation`  
Statut : architecture de conception et prototype ; pas de déploiement.

## 1. Objectif

Faire évoluer la PWA V1–V6 vers une plateforme multi-entreprises avec :
- un site public pour présenter ArtisanIA et gérer les inscriptions ;
- une application privée pour les artisans ;
- une console d'administration réservée aux rôles plateforme ;
- une API sécurisée et un widget public de contact ;
- des données centralisées et synchronisées entre appareils.

La production actuelle sur GitHub Pages et les données locales V1–V6 restent intactes pendant la construction.

## 2. Espaces et domaines cibles

- Site public : `artisania.fr` — présentation, aide et inscription.
- Application artisan : `app.artisania.fr` — espace de travail connecté. Le shell de connexion, l'espace entreprise et les premiers modules connectés sont prototypés dans `app-v7/` ; ils restent séparés de l'application V1–V6 jusqu'à validation de la migration.
- Administration : `admin.artisania.fr` — console privée prototypée dans `admin-v7/`, avec lecture globale et actions de statut réservées au rôle `platform_admin`.
- API : `api.artisania.fr` — authentification, données métier, widget.

Ces domaines sont des cibles de conception. Aucun domaine n'est acheté ni configuré ; ils devront être confirmés avant mise en production.

## 3. Infrastructure candidate et règle de coût

Cloudflare est retenu comme cible technique du prototype, sans déploiement distant :
- Pages : interfaces web statiques ;
- Workers : API et logique serveur ;
- D1 : base relationnelle SQLite ;
- Better Auth : authentification testée localement avec D1 ;
- R2 : binding privé `DOCUMENTS_BUCKET` et flux de transfert/récupération développés et testés avec le bucket local simulé ; le bucket distant `artisania-documents` reste à créer explicitement dans le compte Cloudflare avant déploiement ;
- GitHub : code source, branches, revues et tests.

Le mode local n'engage aucun coût Cloudflare. Les offres gratuites et quotas doivent être vérifiés au moment d'une éventuelle mise en service.

Le développement doit d'abord fonctionner localement avec Wrangler/D1 local. Aucun compte, ressource cloud, moyen de paiement, domaine ou abonnement n'est créé automatiquement. Les quotas gratuits ne sont pas une garantie de disponibilité pour un service professionnel.

D1 est SQLite, pas PostgreSQL, et ne fournit pas les politiques PostgreSQL RLS. L'isolation des entreprises sera donc imposée par l'API, des clés étrangères composites tenant-scoped et des tests de sécurité. Le code métier doit utiliser des interfaces internes pour permettre une migration vers PostgreSQL ou un autre fournisseur.

Voir :
- [Décision technique Cloudflare V7](DECISION_TECHNIQUE_CLOUDFLARE_V7.md)
- [Étude d'hébergement V7](ETUDE_HEBERGEMENT_V7.md)
- [Dictionnaire des données V1–V6](DICTIONNAIRE_DONNEES_V1_V6.md)
- [Démarrer l'espace privé V7 en local](APP_V7_LOCALE.md)
- [Intégration du widget V7](INTEGRATION_WIDGET_V7.md)
- [Console d'administration V7](ADMIN_V7.md)

## 4. Architecture logique

```text
Site public ───────────────┐
Application artisan ───────┼── HTTPS ──> API Worker
Console admin ─────────────┤                 │
Widget public ────────────┘                 ├── Authentification
                                            ├── Autorisations tenant
                                            ├── Validation métier
                                            ├── Journal d'audit
                                            └── Dépôts de données
                                                      │
                                                      v
                                                     D1
```

Le navigateur ne se connecte jamais directement à D1. Toutes les opérations passent par l'API.

Interfaces internes à définir :
- `AuthProvider` : vérifier identité et session ;
- `TenantAccess` : déterminer l'entreprise et le rôle autorisés ;
- `BusinessRepository` : accès aux données métier ;
- `FileStorage` : accès aux fichiers ;
- `AuditLogger` : journaliser les actions sensibles.

Chaque interface doit pouvoir recevoir une implémentation locale et une implémentation Cloudflare.

## 5. Isolation multi-entreprises

Règle fondamentale : aucune donnée métier ne peut être lue ou modifiée par une entreprise différente.

- Chaque entreprise possède un `tenant_id` immuable.
- Les adhésions relient les utilisateurs aux entreprises et définissent les rôles propriétaire, administrateur ou collaborateur.
- L'API récupère l'utilisateur depuis une session vérifiée.
- L'API déduit le tenant depuis une adhésion vérifiée ; elle ne fait jamais confiance au `tenant_id` du navigateur.
- Chaque méthode métier exige un contexte d'accès explicite.
- Chaque requête SQL métier inclut un filtre tenant obligatoire.
- Les relations entre tables utilisent des clés étrangères composites `(tenant_id, id)` afin d'empêcher les liens inter-entreprises au niveau de la base.
- Les accès administrateur et support sont séparés, autorisés côté serveur et journalisés.
- Les suppressions métier privilégient l'archivage ou la suppression logique ; les relations ne sont pas effacées en cascade sans règle validée.

Tests obligatoires : deux entreprises fictives, tentatives de lecture, modification, suppression, recherche, export et téléchargement croisés. Tout échec de ces tests bloque la bêta.

## 6. Modèle de données

Tables plateforme :
- identités et sessions gérées par le fournisseur d'authentification retenu ;
- `tenants`, `memberships`, `tenant_invitations` (secrets hachés, expiration, révocation et acceptation unique), `platform_roles` ;
- `plans`, `subscriptions` (sans paiement activé) ;
- `audit_events` ;
- `widget_installations`, `widget_allowed_origins`, `inbound_requests` ;
- `import_jobs`, `migration_id_map`.

Tables métier tenant-scoped :
- paramètres entreprise, tarifs ;
- clients, prospects, chantiers, tâches et actions de tâches ;
- planning, notes, devis et lignes de devis ;
- factures et paiements, dépenses ;
- fournisseurs, matériaux, listes d'achat et commandes ;
- communications et modèles ;
- transactions bancaires importées ;
- documents et métadonnées ;
- entités/liens de mémoire.

Le schéma initial se trouve dans `backend/d1/migrations/0001_platform_core.sql`. Il est provisoire et sera affiné après tests et cartographie détaillée. Le payload historique V1–V6 est conservé pendant la migration afin de ne perdre aucun champ inconnu.

## 7. Authentification et rôles

Better Auth est le candidat initial, sous réserve de tests de compatibilité Workers + D1. Aucune authentification « maison » ne doit être développée.

Exigences avant bêta :
- vérification d'adresse email ;
- sessions sécurisées et révocables ;
- cookies Secure, HttpOnly et SameSite ;
- protection CSRF et politique CORS restrictive ;
- limitation des tentatives de connexion et récupération de compte ;
- contrôle d'accès serveur pour chaque route ;
- authentification renforcée pour les rôles plateforme ;
- journalisation des changements de rôle et suspensions.

Les rôles plateforme ne peuvent pas être attribués par une route publique ou par l'utilisateur lui-même.

## 8. Agent de contact et widget public

- Le widget est un composant public distinct de l'application artisan.
- Chaque installation possède un identifiant public non secret et une liste d'origines autorisées.
- L'API valide les entrées, applique des limites anti-abus et rattache la demande au tenant de l'installation.
- Le widget ne contient aucune clé privée ni jeton de compte artisan.
- L'artisan consulte les demandes dans son application après authentification.
- Les accusés de réception et réponses sont des brouillons tant qu'un envoi réel n'est pas configuré, autorisé et validé.
- Les intégrations email et téléphone viennent après le widget et nécessitent une étude séparée.

Prototype local réalisé : routes de gestion des installations, statut désactivé par défaut, origines autorisées, réception publique, rattachement CRM, brouillon d'accusé de réception et protections anti-abus. Le composant visuel est dans `widget/v1.js` ; l'écran artisan permet de créer/activer une installation et de copier le snippet local. Le test sur CMS réels, la revue de confidentialité et le déploiement restent à faire. Voir [API du widget public](API_WIDGET_PUBLIC_V7.md).

## 9. Documents et stockage

Les fichiers V4 ne sont pas stockés dans les colonnes JSON de D1. Les métadonnées sont en base ; les binaires utilisent un stockage objet privé via l'interface `FileStorage`.

État du prototype : les binaires importés sont écrits dans le binding privé R2 `DOCUMENTS_BUCKET`. Les clés d'objets restent côté serveur ; aucune URL publique ou signée n'est exposée. La liste des métadonnées et le téléchargement passent par l'API authentifiée, qui vérifie l'adhésion au tenant. Les fichiers sont contrôlés en taille et SHA-256, et le téléchargement renvoie `no-store` et `nosniff`.

Le test local utilise le bucket R2 simulé par Wrangler. Le bucket distant `artisania-documents` n'a pas été créé et aucun déploiement n'a été effectué. Avant production, il faudra encore vérifier les coûts, les limites, la politique de conservation, la sauvegarde indépendante et la restauration complète.

## 10. Migration V1–V6

1. Export local sans modifier les sources.
2. Prévisualisation du nombre d'éléments par collection, fichiers, doublons et références orphelines.
3. Détection des données d'exemple et des copies redondantes V5.
4. Mapping explicite des identifiants locaux vers les identifiants cloud.
5. Import transactionnel et idempotent.
6. Vérification des relations client–chantier–tâche–devis–facture–document.
7. Rapport d'import et possibilité de réexport.
8. Confirmation explicite de l'utilisateur avant toute bascule vers le cloud.
9. Conservation des données locales et d'une sauvegarde exportable.

État du prototype : l'API sait créer, consulter, annuler et confirmer un aperçu. La confirmation est réservée aux rôles owner/admin, compare l'empreinte déclarée du plan (64 caractères hexadécimaux), bloque les plans contenant des erreurs et exige un accusé de revue si des avertissements sont présents. La confirmation enregistre le consentement ; le transfert est ensuite effectué séparément par lots. L'importeur prend en charge les 26 collections métier inventoriées, les relations strictement résolues par correspondance d'identifiants et les fichiers documentaires présents. Les lots et binaires sont contrôlés par SHA-256, l'import est reprenable et idempotent, et les fichiers sont stockés dans le bucket R2 local privé. Le digest global du plan n'est toutefois pas recalculé par le serveur à partir de la sauvegarde source. La liste et le téléchargement des documents sont maintenant accessibles dans l'espace artisan via des routes tenant-scoped.

Limites restantes : reprise automatique liée au navigateur et à son stockage local ; bucket R2 distant non créé ; aucune migration de données réelles ; aucun effacement automatique des données locales.

## 11. Sauvegardes, confidentialité et lancement

L'historique D1 gratuit sur 7 jours ne suffit pas à lui seul pour un service professionnel. Avant toute bêta avec de vraies données :
- sauvegarde chiffrée indépendante de l'hébergeur ;
- sauvegarde des documents et de la base ;
- restauration complète testée ;
- export utilisateur ;
- politique de conservation et de suppression ;
- mentions légales, politique de confidentialité, CGU et processus de droits RGPD ;
- revue de sécurité et vérification de la localisation/du traitement des données ;
- budget et procédure d'arrêt propre si un quota gratuit est atteint.

Les tests V7 utilisent exclusivement des données fictives jusqu'à validation de ces conditions.

## 12. Phasage

### Phase 0 — cadrage et inventaire
Terminée : architecture, étude d'hébergement, inventaire et dictionnaire des données.

### Phase 1 — socle de base
Prototype local réalisé : schéma D1 initial, clés tenant-scoped, tests de contraintes et plan de migration.

### Phase 2 — API et authentification
Prototype local réalisé : Worker, Better Auth, migrations locales, routes privées et tests d'autorisation. Le fournisseur d'email réel, la récupération de compte et la configuration de production restent à faire.

### Phase 3 — application connectée
Prototype local enrichi : shell artisan, profil professionnel d'entreprise, liste privée de documents avec téléchargement, gestion des membres et de leurs accès par le propriétaire, invitations à usage unique avec email vérifié, et affichage de l'offre et de l'état d'abonnement. Les premiers modules métier cloud et le widget sont raccordés. La synchronisation multi-appareils réelle, l'envoi transactionnel des invitations, la migration complète V1–V6 vers les fonctions métier et le raccordement du cerveau restent à terminer.

### Phase 4 — console d'administration
Prototype local réalisé : tableau de bord, liste d'entreprises, journal d'audit, suspension/réactivation protégées côté serveur. L'offre et l'état d'abonnement sont visibles, mais les changements d'offre, la facturation et la gestion avancée des abonnements ne sont pas activés. Les invitations, la gestion des comptes plateforme et la procédure d'attribution initiale des rôles restent à finaliser.

### Phase 5 — widget et agent connecté
Prototype local réalisé : configuration, activation, snippet, réception sécurisée et rattachement CRM. Tests CMS/mobile, notifications et déploiement restent à faire.

### Phase 6 — bêta privée
À faire : tests sécurité, sauvegardes/restauration, confidentialité, performance et coût réel.

## 13. Critères d'acceptation

- Deux entreprises ne peuvent jamais consulter ni modifier les données l'une de l'autre.
- Un utilisateur retrouve ses données depuis plusieurs appareils.
- Une demande widget arrive uniquement dans la boîte de réception du bon artisan.
- Un administrateur gère les comptes sans contourner les permissions des entreprises.
- Une sauvegarde complète est restaurable.
- Les données locales V1–V6 peuvent être importées sans perte ni suppression automatique de la source.
- Les quotas et erreurs d'infrastructure ne déclenchent jamais de facturation non autorisée.
- La production GitHub Pages actuelle n'est remplacée qu'après validation explicite.

## 14. État de la branche

Le travail V7 est isolé dans `platform/v7-cloud-foundation`. Les validations API/D1, les tests navigateur V7 et la génération du package passent sur la dernière version validée. La branche principale et le site public ne sont pas modifiés. Aucun compte cloud, ressource distante, paiement, transfert de données réelles ou déploiement n'a été effectué.
