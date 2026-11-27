# Icônes Unsaid

Les SVG sont les exports Figma originaux, conservés sans modification du tracé, de la couleur ou du `viewBox`. Un slot d’interface peut être plus grand que le dessin : centrer le SVG à ses dimensions racine, sans l’étirer à la taille du slot.

## Notes privées — V3

| Fichier | Nœud Figma | Dimensions du SVG | Slot | Couleur |
| --- | --- | --- | --- | --- |
| `icon-note-plus.svg` | [303:764](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=303-764) | 16,5 × 16,5 | 24 × 24 | Blanc |
| `icon-note-check.svg` | [303:1153](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=303-1153) | 24,375 × 24,375 | 26 × 26 | Blanc |
| `icon-note-message.svg` | [245:477](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=245-477) | 15,3 × 15,3 | 18 × 18 | `#D91A62` |
| `icon-note-lock.svg` | [291:731](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=291-731) | 17 × 18,6667 | 20 × 20 | `#76606F` |

Exportés le 2 novembre 2026 depuis les instances du parcours et les variantes de carte utilisées par le storyboard corrigé `303:718`. Les snippets Code Connect référencent des composants Simple Design System absents de cette application React Native ; les exports vectoriels exacts sont utilisés à leur place. Les URL temporaires de téléchargement ne sont pas des sources d’exécution.

## Partage — V3

| Fichier | Nœud ou panneau source | Dimensions racine | Slot |
| --- | --- | --- | --- |
| `icon-share-send.svg` | `247:924`, choix Partager maintenant | 22 × 22 | 24 |
| `icon-share-calendar.svg` | `61:23`, instance du choix Programmer | 20,5 × 22,5 | 24 |
| `icon-share-clock.svg` | `248:599`, heure locale | 20,2583 × 20,2583 | 22 |
| `icon-share-next.svg` | `248:405`, mois suivant | 15,125 × 15,125 | 22 |
| `icon-share-time-next.svg` | `248:604`, ouverture du choix horaire | 12,375 × 12,375 | 18 |
| `icon-note-share.svg` | `291:708`, action Partager | 15,5556 × 15,5556 | 20 |
| `icon-note-scheduled.svg` | `291:716`, action Prévu | 18,4167 × 18,4167 | 20 |
| `icon-note-shared.svg` | `291:721`, discussion ouverte | 13,75 × 13,75 | 20 |

Exports originaux du 2 novembre 2026, centrés par `Icon` dans leurs slots et sans redimensionnement du dessin. Les icônes existantes Retour, Fermer, message et cadenas sont réutilisées dans leurs slots identiques.

Dans le panneau de partage sombre, les exports monochromes reçoivent une teinte de rendu issue des rôles existants : `text` pour envoi, calendrier, navigation et fermeture ; `primary` pour l’horloge ; `muted` pour la petite flèche horaire. Le mode clair garde les couleurs Figma, et les boutons blancs `IconButton` gardent leurs icônes non teintées. Les fichiers SVG, leurs tracés et leurs dimensions restent inchangés. Ces exports contenant des couleurs fixes, sans `var()`, `svgVariables` ne peut pas les adapter : `expo-image` applique `tintColor` (rendu rasterisé sur iOS, aux dimensions d’origine), conformément à la [documentation Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/image/#svgvariables).

## Discussions texte et vocal — V3

| Fichier | Instance Figma | Dimensions racine | Contrôle |
| --- | --- | --- | --- |
| `icon-chat-send.svg` | `303:1227`, flèche du composeur texte | 15,125 × 15,125 | Bouton 48 × 48 |
| `icon-chat-mic.svg` | `303:2306`, maintien du microphone | 14,6667 × 14,6667 | Bouton 48 × 48 |
| `icon-chat-play.svg` | `303:2363`, lecture du vocal | 14,6667 × 14,6667 | Bouton 48 × 48 |
| `icon-chat-stop.svg` | `303:2364`, arrêt de lecture | 21,8333 × 21,8333 | Bouton 48 × 48 |

Exports originaux du 7 novembre 2026. Les composants Code Connect web ne sont pas des composants de ce projet React Native. Les fichiers restent inchangés ; les couleurs de rendu suivent les rôles `onPrimary`/`text` selon le contrôle. L’horloge d’attente est le même asset Lucide déjà utilisé pour les notes, sans libellé visible. La forme d’onde interactive est construite avec les barres du nœud `303:2365` ; elle n’est pas une capture d’écran utilisée comme interface.

## Profil, protection et activité — V3

Exports originaux du 26 novembre 2026 : `icon-protection-lock.svg` depuis `522:1015` (40,8 × 44,8, slot48), `icon-activity-bell.svg` depuis `452:2926` (26,8002 × 29,4619, slot32), `icon-profile-bell.svg` depuis `535:2070` (15,0751 × 16,5723, slot18). Les tracés, dimensions et couleurs des exports restent intacts ; les rôles du thème existant s’appliquent au rendu sombre. Le cadenas de la ligne Profil utilise l’export original `icon-profile-lock.svg` depuis `535:2061` (15,3 × 16,8, slot18), distinct du cadenas gris des textes de sécurité. Les icônes flèche et fermeture existantes sont réutilisées.
