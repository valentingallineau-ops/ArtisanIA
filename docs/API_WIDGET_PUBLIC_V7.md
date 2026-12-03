# ArtisanIA V7 — API du widget public de contact

Date : 3 décembre 2026  
Branche : `platform/v7-cloud-foundation`  
Statut : API et composant visuel prototype local, non déployés. Le script `widget/v1.js` et l'interface de configuration `app-v7/` existent ; l'hébergement et la validation avant bêta restent à faire.

## 1. Parcours

1. Un membre propriétaire ou administrateur crée une installation de widget pour son entreprise.
2. Il déclare une à dix origines exactes autorisées (par exemple `https://www.atelier.fr`).
3. L'installation est créée avec le statut `disabled`.
4. Après vérification du domaine, un propriétaire ou administrateur peut la passer à `active`.
5. Le site envoie les demandes vers l'API publique avec le `public_id`.
6. L'API vérifie le statut de l'installation et de l'entreprise, l'origine, la taille et les champs.
7. La demande est enregistrée dans la boîte de réception de l'entreprise et reliée à un client ou prospect existant, ou à un nouveau prospect.

Aucun message de réponse n'est envoyé automatiquement. Un brouillon d'accusé de réception est créé pour validation par l'artisan.

## 2. Routes privées

Toutes les routes privées nécessitent une session Better Auth valide et une adhésion active à l'entreprise.

- `GET /api/v1/tenants/:tenantId/widget-installations` — lister les installations et leurs origines.
- `POST /api/v1/tenants/:tenantId/widget-installations` — créer une installation.
- `PATCH /api/v1/tenants/:tenantId/widget-installations/:widgetId` — modifier le libellé, le statut ou les origines.

Seuls les rôles `owner` et `admin` peuvent créer ou modifier une installation. Les origines sont limitées à dix valeurs HTTPS exactes ; HTTP n'est accepté que pour `localhost` et `127.0.0.1` pendant les tests. Les jokers et origines avec chemin, identifiants, paramètres ou fragment sont refusés.

## 3. Route publique

- `OPTIONS /api/public/widget/:publicId/requests` — pré-vérification CORS.
- `POST /api/public/widget/:publicId/requests` — recevoir une demande.

Champs acceptés :

| Champ | Règle |
|---|---|
| `name` | obligatoire, 160 caractères maximum |
| `email` | facultatif, format vérifié |
| `phone` | facultatif, format et longueur vérifiés |
| `city` | facultatif, 120 caractères maximum |
| `address` | facultatif, 200 caractères maximum |
| `subject` | facultatif, 160 caractères maximum |
| `availability` | facultatif, 500 caractères maximum |
| `message` | obligatoire, 5 000 caractères maximum |
| `privacy_accepted` | doit être `true` |
| `website` | champ piège anti-robot, doit rester vide |

Au moins une coordonnée (email ou téléphone) est obligatoire. Les corps JSON sont limités à 12 Ko. Les champs inattendus sont rejetés.

## 4. Protections

- Identifiant public aléatoire de 256 bits ; aucune clé de compte artisan n'est exposée.
- Origine vérifiée côté serveur contre `widget_allowed_origins` ; CORS seul n'est pas considéré comme une autorisation.
- Installation et entreprise doivent être actives.
- Limite de cinq demandes par IP et par fenêtre de cinq minutes, et trente demandes par widget sur la même fenêtre.
- Adresse IP jamais enregistrée en clair : seul un condensat SHA-256 combiné au secret serveur, à l'entreprise et au widget est conservé dans les compteurs temporaires.
- Les anciens compteurs de plus de 24 heures sont nettoyés lors des nouvelles demandes.
- Champ piège anti-robot ; les soumissions qui le remplissent reçoivent une réponse neutre sans être enregistrées.
- Les informations reçues ne sont jamais renvoyées dans la réponse publique.
- Les accès de l'entreprise restent protégés par l'authentification et le contrôle tenant côté API.

La limitation D1 est une protection de prototype. Avant une ouverture publique importante, elle devra être complétée par une limitation à la périphérie (WAF/Cloudflare Rate Limiting), une surveillance des abus et une politique de conservation validée.

## 5. Rattachement CRM

- Si l'email ou le téléphone correspond à un client actif de l'entreprise, la demande est liée à ce client.
- Sinon, si une fiche prospect correspond, la demande est liée à ce prospect.
- Sinon, un prospect est créé avec l'origine `widget`, puis la demande lui est reliée.
- Les demandes suivantes d'un même prospect réutilisent sa fiche au lieu de créer un doublon.
- Une priorité `urgent` est attribuée par détection de quelques mots-clés français ; cette détection est indicative et devra être paramétrable par métier.

La réponse publique reste identique quel que soit le rattachement CRM : elle ne révèle pas si l'entreprise connaît déjà la personne.

## 6. Tests locaux

Le test d'intégration Better Auth/D1 couvre maintenant :
- création et liste d'une installation ;
- refus d'accès d'une autre entreprise ;
- désactivation par défaut ;
- activation explicite ;
- pré-vérification CORS depuis une origine autorisée ;
- refus d'une origine non autorisée ;
- réception d'une demande publique ;
- rattachement à un nouveau prospect, réutilisation d'un prospect et rattachement à un client existant ;
- champ piège sans stockage ;
- limitation après cinq demandes dans la fenêtre.

La migration `0003_widget_rate_limits.sql` crée les compteurs de limitation tenant-scoped. Le test de schéma vérifie également leur clé étrangère composite.

## 7. Limites avant utilisation réelle

- Le composant visuel embarquable et la copie du snippet sont présents dans le prototype local ; ils ne sont pas hébergés sur un domaine public.
- Aucun domaine de production ni compte Cloudflare n'est configuré.
- Aucun email ou SMS n'est envoyé ; aucun calendrier externe n'est connecté.
- Les textes d'information, la politique de confidentialité et les durées de conservation doivent être validés avant une bêta avec de vraies demandes.
- Le widget reste désactivé tant que l'entreprise ne l'a pas explicitement activé.
