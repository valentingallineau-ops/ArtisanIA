# ArtisanIA V7 — intégration du widget sur le site d'un artisan

Date : 3 décembre 2026  
Statut : composant embarquable prototype ; ne pas installer sur un site public avant le déploiement et la validation de l'API.

## 1. Principe

Le widget est un petit composant JavaScript autonome. Il crée son interface dans un Shadow DOM pour limiter les conflits avec les styles du site qui l'héberge. Il n'utilise ni cookie, ni compte visiteur, ni bibliothèque tierce. Il transmet uniquement les champs du formulaire à l'API ArtisanIA, sans envoyer les cookies du site.

## 2. Extrait d'intégration cible

Après activation d'une installation dans l'application artisan `app-v7/`, le propriétaire peut copier un extrait local de ce type. Le snippet de production ne doit être utilisé qu'après hébergement du script et de l'API sur leurs domaines définitifs :

```html
<script
  src="https://artisania.fr/widget/v1.js"
  data-widget-id="IDENTIFIANT_PUBLIC_FOURNI_PAR_ARTISANIA"
  defer
></script>
```

L'identifiant public est propre à l'installation et n'est pas une clé de compte. Les origines autorisées restent vérifiées côté serveur.

## 3. Test local du composant

Une fois le Worker local démarré sur le port 8787 et le site de test servi sur le port 8000, l'extrait peut prendre cette forme :

```html
<script
  src="http://127.0.0.1:8000/widget/v1.js"
  data-widget-id="IDENTIFIANT_PUBLIC_DE_TEST"
  data-api-base="http://127.0.0.1:8787"
  defer
></script>
```

Dans la configuration de l'installation de test, l'origine autorisée doit être exactement `http://127.0.0.1:8000`. L'installation doit être activée explicitement.

## 4. Comportement

- Bouton flottant ouvrant un formulaire responsive.
- Champs nom, email, téléphone, ville, objet et description.
- Email ou téléphone obligatoire.
- Validation de l'accord de transmission de la demande.
- Champ piège anti-robot invisible.
- États d'envoi, de réussite, de limitation et d'erreur.
- Navigation clavier et fermeture avec Échap.
- Styles isolés du site hôte par Shadow DOM.

## 5. À terminer avant bêta

- Héberger le fichier `widget/v1.js` sur le domaine statique définitif.
- Configurer le domaine API et CORS en production.
- Tester l'écran de configuration et le snippet sur plusieurs CMS et constructeurs de sites, notamment sur mobile.
- Tester sur plusieurs CMS et constructeurs de sites, notamment sur mobile.
- Faire valider les textes de confidentialité et les obligations d'information avant toute collecte réelle.
