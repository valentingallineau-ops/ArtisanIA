# ArtisanIA V7 — console d'administration de plateforme

Date : 10 décembre 2026  
Statut : prototype local avec interface `admin-v7/` et API protégée côté serveur ; non déployé.

## 1. Séparation des rôles

La console `admin-v7/` est distincte de l'espace artisan `app-v7/`. Elle affiche un tableau de bord, une liste d'entreprises (offre et état d'abonnement visibles) et le journal d'audit. Les changements d'offre ou d'abonnement ne sont pas encore pilotés depuis l'interface. Dans l'espace artisan, le propriétaire peut gérer les rôles et les accès des membres existants ; les invitations ne sont pas encore disponibles.

- `platform_admin` : lecture globale, suspension/réactivation des entreprises, consultation du journal d'activité.
- `support` : lecture globale uniquement.
- Compte artisan sans rôle de plateforme : refusé par l'API avec HTTP 403.

Le rôle est lu dans la table `platform_roles` à chaque requête. Masquer un bouton dans l'interface ne constitue pas une protection : les routes API répètent le contrôle côté serveur.

Aucun endpoint public ne permet de créer ou de modifier un rôle de plateforme. Un propriétaire d'entreprise ne peut pas devenir administrateur de plateforme depuis son compte.

## 2. Routes protégées

- `GET /api/v1/platform/me`
- `GET /api/v1/platform/overview`
- `GET /api/v1/platform/tenants`
- `GET /api/v1/platform/audit-events`
- `PATCH /api/v1/platform/tenants/:tenantId/status` — rôle `platform_admin` seulement ; valeurs autorisées : `active` et `suspended`.

Les changements de statut sont enregistrés dans `audit_events`. La fermeture définitive d'un espace et la suppression de données ne sont pas proposées dans cette console.

## 3. Préparer un administrateur local

1. Crée un compte de test local avec `app-v7/` en suivant [le guide local V7](APP_V7_LOCALE.md).
2. Récupère l'identifiant de ce compte dans la base D1 locale.
3. Attribue le rôle uniquement à ce compte de test dans `platform_roles`, avec une commande D1 locale.
4. Ouvre `http://127.0.0.1:4173/admin-v7/` et connecte-toi.

Exemple de commande de développement, à adapter à l'email de test :

```powershell
npx wrangler --config wrangler.auth-test.jsonc d1 execute artisania-local --local --command "INSERT INTO platform_roles(user_id,role,granted_by_user_id,created_at) SELECT id,'platform_admin',NULL,datetime('now') FROM user WHERE email='admin-test@example.invalid';"
```

Cette commande ne doit être utilisée que sur la base locale jetable. Ne donne jamais le rôle `platform_admin` à un compte artisan. En production, la procédure d'attribution devra être réservée à l'opérateur autorisé et journalisée.

## 4. Tests

Le test d'intégration D1 vérifie :
- qu'un compte ordinaire reçoit 403 ;
- qu'un rôle `platform_admin` attribué côté base permet l'accès ;
- qu'un rôle `support` permet la lecture mais pas la modification ;
- que les statistiques et la liste des entreprises sont accessibles ;
- qu'un `platform_admin` peut suspendre puis réactiver une entreprise ;
- que le changement produit une entrée d'audit.

Le test navigateur vérifie la connexion, l'affichage du tableau de bord, le contrôle d'accès et les actions de statut.

## 5. Limites

- Aucun administrateur n'est créé automatiquement.
- Aucun outil de création/révocation de rôles n'est exposé dans l'interface.
- Pas de facturation, de gestion d'abonnements payants, d'export global ni d'accès aux documents privés.
- Les accès de support doivent être limités aux personnes réellement autorisées.
- Console et API non déployées ; aucune entreprise réelle n'est affectée.
