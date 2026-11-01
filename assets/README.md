# Assets Unsaid V2

Source : [Figma Unsaid V2](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=57-48). Exports locaux chargés par `require`, sans URL temporaire.

| Asset | Source / usage |
| --- | --- |
| brand/signature.svg | Export intégral 63:8, 140 × 33,185 ; header |
| brand/logo-white.svg, logo-rose.svg | Monogrammes officiels ; Compte et identité |
| onboarding/welcome-couple.png | Illustration Accueil 63:2, 1230 × 1278 ; slot 342 × 320, contain |
| icons/back.svg, close.svg, lock.svg, bell.svg | Composants complets 61:26, 61:40, 61:8, 61:17 ; canvas 24 × 24 |
| icons/clock.svg, users.svg, message.svg | Assets des états d’attente/arrivée V2 |
| brand/app-icon-source.png | App icon 61:134, export PNG 1024 × 1024 |
| brand/monogram-white.png | Instance 61:135, export PNG 1024 × 1024 |
| brand/app-icon.png | Icône aplatie sur le même fond framboise pour supprimer l’alpha iOS |
| brand/adaptive-foreground.png | Monogramme 640 × 640 centré sur 1024 × 1024 transparent pour Android |
| brand/notification.png | Monogramme blanc transparent 96 × 96 |
| brand/favicon.png | Icône réduite à 48 × 48 |

Dérivés PNG préparés avec Jimp fourni par Expo : redimensionnement et composition des exports officiels, sans redessiner les tracés. Le système applique le masque natif des icônes. Les anciens assets du template ne sont plus référencés dans `app.json`.

Journey 02 also uses the complete 24 × 24 SVG components exported from Figma V2: `book` (61:2), `photo` (61:20), `plus` (61:31), `calendar` (61:23), `settings` (61:34), and `edit` (61:85). Geometry is the original Figma export; colors are applied with the shared themed Icon component.
