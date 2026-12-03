# ArtisanIA V7 — évaluation initiale de l'hébergement

Date de vérification : 3 décembre 2026  
Statut : recommandation de prototype, pas encore de choix de production.

## Besoin

ArtisanIA a besoin d'une base relationnelle, d'une authentification, d'un stockage privé des documents, d'une API serveur et de mécanismes de contrôle d'accès multi-entreprises. Le service doit pouvoir démarrer avec un coût minimal, mais ne doit pas dépendre durablement d'un plan gratuit sans sauvegardes ni garantie de disponibilité.

## Candidat principal à tester : Supabase

Supabase regroupe PostgreSQL, Auth, Storage, API et fonctions serveur. Cela correspond bien au prototype d'une plateforme multi-entreprises et évite de gérer immédiatement plusieurs services indépendants.

### Points favorables vérifiés
- Le plan Free annonce 2 projets actifs, 500 Mo de base de données, 1 Go de stockage de fichiers, 5 Go d'egress et jusqu'à 50 000 utilisateurs actifs mensuels inclus.
- Le plan Free est à 0 $, adapté à un prototype sans données de vrais clients.
- Une région spécifique « West EU (Paris) » (`eu-west-3`) est proposée ; Francfort (`eu-central-1`) est également disponible.
- Les fonctionnalités Postgres, Auth, Storage et les contrôles d'accès peuvent former le socle technique commun.

### Limites importantes
- Les projets gratuits peu actifs peuvent être mis en pause après environ une semaine ; ils doivent être réactivés depuis le tableau de bord.
- Le plan Free n'inclut pas les sauvegardes automatiques.
- Les quotas de stockage et de base sont limités.
- Le plan Pro est affiché à partir de 25 USD/mois ; il comprend notamment 8 Go de disque et des sauvegardes quotidiennes conservées 7 jours. Les coûts peuvent augmenter avec l'usage et les options.
- Le choix de région est irréversible pour un projet existant : changer de région nécessite une migration vers un nouveau projet.
- Une région européenne ne suffit pas à démontrer à elle seule la conformité RGPD : contrats, sous-traitants, paramètres, durée de conservation, sécurité et procédures restent à traiter.

## Recommandation

1. Utiliser Supabase Free uniquement pour un environnement de développement avec données fictives.
2. Choisir la région précise Paris (`eu-west-3`) pour le prototype si elle est encore disponible au moment de la création ; confirmer la région avant toute création, car elle ne pourra pas être modifiée ensuite.
3. Ne pas importer de données personnelles réelles et ne pas ouvrir les inscriptions publiques sur le projet gratuit de développement.
4. Avant une bêta avec de vrais artisans, chiffrer le coût de production, activer un niveau de service avec sauvegardes adaptées, tester une restauration et examiner les engagements de traitement des données.
5. Conserver une couche d'accès au backend dans le code ArtisanIA pour que les modules métier ne dépendent pas directement des détails du fournisseur.
6. Prévoir un export complet et documenté pour permettre une migration vers un autre PostgreSQL.

## Alternatives à comparer avant mise en production

- PostgreSQL managé avec fournisseur d'authentification distinct : davantage de contrôle, mais davantage d'intégration et d'exploitation à maintenir.
- Hébergement PostgreSQL auto-géré : peut être économique à long terme, mais impose mises à jour, surveillance, sauvegardes, sécurité et restauration. Ce n'est pas le meilleur premier pas pour un prototype.

## Liens officiels consultés

- Tarifs : https://supabase.com/pricing
- Régions : https://supabase.com/docs/guides/platform/regions
- Mise en pause des projets gratuits : https://supabase.com/docs/guides/platform/free-project-pausing
- Facturation : https://supabase.com/docs/guides/platform/billing-on-supabase

## Décision actuelle

Supabase est retenu comme candidat de prototype, pas comme décision irrévocable de production. Aucun projet cloud n'est créé, aucun paiement n'est engagé et aucune donnée réelle n'est transférée à ce stade.
