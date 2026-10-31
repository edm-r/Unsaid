# Validation native des parcours

La PR est testée sur des binaires EAS dans un émulateur Android GitHub et un simulateur iOS GitHub. Les builds automatiques de Dev restent gérés par le workflow existant.

Le parcours fournit ses scénarios Maestro dans `.maestro/flows` et un manifeste `.maestro/builds.json` :

```json
{
  "android": {"id": "EAS_BUILD_ID", "commit": "FULL_SOURCE_SHA", "url": "https://expo.dev/artifacts/eas/ARTIFACT.apk"},
  "ios": {"id": "EAS_BUILD_ID", "commit": "FULL_SOURCE_SHA", "url": "https://expo.dev/artifacts/eas/ARTIFACT.tar.gz"}
}
```

Le commit de chaque binaire doit être un ancêtre de la PR. Aucun changement de sources applicatives, d’assets, de dépendances ou de configuration native ne peut suivre ce commit sans nouveau build. Des corrections de tests et de documentation peuvent ensuite être validées avec le même binaire.

Le téléchargement accepte uniquement les liens d’artefacts Expo. Les jobs n’utilisent aucun secret. Maestro est figé en version 2.12.0 ; les actions GitHub sont figées par SHA. Les captures et rapports JUnit sont disponibles dans les artefacts `native-android` et `native-ios`, conservés 14 jours.

Lors de l’installation initiale, les jobs natifs attendent le premier manifeste. Dès qu’un manifeste existe dans Dev, sa suppression fait échouer le contrôle. Une PR de parcours ne doit être fusionnée qu’après publication de son manifeste et réussite des deux jobs natifs.

Les exécutions utilisent le quota GitHub Actions du dépôt. Aucun abonnement Maestro Cloud ou EAS Workflows payant n’est requis. Les comptes et données des scénarios doivent rester fictifs ; les captures ne doivent contenir aucune donnée personnelle.

Le pilote XCTest dispose de cinq minutes pour démarrer sur un simulateur GitHub neuf. Un dépassement reste un échec du job ; aucun scénario n’est ignoré. Les journaux détaillés iOS facilitent le diagnostic d’un échec avant le premier scénario. Ce réglage suit la [configuration officielle du délai Maestro](https://docs.maestro.dev/maestro-cli/environment-variables).

L’émulateur Android demande une partition de données de 2 Go, mais l’image API 36 impose un minimum de 7,4 Go. Le runner n’en avait plus que 6,7 Go après installation de l’image système. Le workflow retire donc le SDK .NET inutilisé du runner GitHub temporaire avant de télécharger l’APK et de créer l’émulateur. Les outils Android restent installés.
