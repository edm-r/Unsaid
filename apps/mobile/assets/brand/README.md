Sources Figma du parcours V3 : fichier `dxjmrp6M7u3RjLW2S9v2MJ`, page `242:1312`.

- `welcome-monogram.svg` : calque `I242:1319;61:119;61:115`, logement de signature 33,1852 px.
- `space-monogram.svg` : calque `I242:1346;61:119;61:115`, même géométrie exportée pour l’espace.
- `app-icon.svg` : export vectoriel original du composant officiel `61:134`, monogramme blanc sur framboise. Ce composant de la bibliothèque V2 fournit l’identité encore réutilisée par les écrans V3.
- `app-icon.png` : rasterisation déterministe de ce SVG en 1024 × 1024 avec Sharp. Le fond framboise est opaque dans les coins : iOS/Android appliquent leur propre masque natif ; aucun tracé du monogramme n’est modifié.
- `splash-monogram.png` : rasterisation de `welcome-monogram.svg` en 192 × 192, affichée à 64 points sur le fond de la charte par le plugin Expo SplashScreen.

Les ressources SVG originales sont conservées. Aucun rendu d’écran complet, URL Figma temporaire ou image générée n’est utilisé comme ressource d’interface.
