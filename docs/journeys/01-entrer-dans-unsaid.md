# Parcours 01 — Entrer dans Unsaid

Branche : `feat/01-entrer-dans-unsaid`, issue de `Dev` après le merge de la PR #1 confirmé par le propriétaire. Services simulés explicitement acceptés.

## Périmètre

Accueil → création ou retour → code → prénom → invitation ou saisie d’un code → confirmation du partenaire → notifications → arrivée dans l’espace.

La route `/space` marque la fin de ce parcours. Le parcours Messages complet (onglets, rédaction, dépôt, demandes de lecture) reste à implémenter sur sa branche ; l’arrivée ne prétend pas implémenter tout le frame Messages.

[Fichier Figma V2](https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=57-49) :

| Écran / état | Nœud |
| --- | --- |
| Accueil | 63:2 |
| Compte | 63:37 |
| Code | 67:313 |
| Prénom | 67:364 |
| Liaison / invitation en attente | 63:81, 63:107 |
| Invitation / saisie | 67:391, 67:412 |
| Confirmation | 67:422 |
| Notifications | 107:1882 et états du prototype |
| Arrivée, limite du parcours | 63:138, 63:229 |
| Guide des scénarios | 114:937 |

Couleurs, typographies et espacements utilisent les tokens V2. Assets officiels locaux, sans URL temporaire à l’exécution. Safe areas et clavier s’adaptent à l’appareil ; maquette de référence : 390 × 844. Les indications de démonstration sont ajoutées pour ne pas faire croire à un vrai envoi d’e-mail. Les commandes de correction/reset du prototype sont remplacées par de vrais champs modifiables.

## Simulation

`OnboardingService` définit le contrat injectable ; `mock-service.ts` implémente la simulation locale, clé AsyncStorage `unsaid.demo.onboarding.v1`. Remplacer cet adaptateur intégralement avant une authentification de production. Ces données ne constituent ni un jeton sécurisé ni un compte distant.

- OTP : **148926**, valable dix minutes, renvoi après trente secondes, consommé après vérification persistée. Le défi expire également à la fermeture de l’app.
- Compte préchargé : **retour@example.com**, prénom Alex.
- Invitation : **S0LEIL** (zéro), partenaire Sam. « Vérifier notre lien » simule sa réponse ; aucun second appareil n’est contacté.
- Profil, invitation, lien et préférence de notification sont persistants.
- Actions asynchrones protégées contre les doubles soumissions ; erreurs et corrections sans effacer les saisies.
- Permissions réellement demandées au système mobile, relues au retour des réglages. Aucun push ni contenu de notification n’est envoyé ; APNs est désactivé pour cette version locale.

## Recette sur appareil

1. Installation neuve : vérifier logo, illustration, halo, police, boutons ; créer un espace.
2. Essayer un e-mail invalide, corriger avec une adresse fictive. Fermer puis rouvrir le panneau de code : adresse et défi valide restent.
3. Essayer **000000**, corriger avec **148926**. Vérifier le renvoi après trente secondes. Essayer un prénom vide, puis saisir un prénom au clavier.
4. « J’ai reçu un code » : essayer **ERREUR**, corriger avec **S0LEIL**. Annuler la confirmation : aucun lien enregistré.
5. Inviter, copier le code, fermer. Retrouver l’attente, vérifier le lien et confirmer Sam.
6. Refuser la permission native, vérifier l’explication et les réglages, continuer avec « Plus tard ». Tester aussi l’autorisation sur une autre installation ou après modification dans les réglages.
7. Fermer puis rouvrir l’app : le lien reste et le panneau ne revient pas spontanément. La cloche retrouve les préférences.
8. Avant liaison, le retour depuis « À deux » déconnecte. Tester « Déjà un compte » avec **retour@example.com** : aucun prénom redemandé.

Après liaison, la gestion du compte appartient au parcours suivant. Pour recommencer depuis zéro, utiliser une installation de test distincte ou réinitialiser les données de **cette application de démonstration** dans les réglages Android.

## Validation — 31 octobre 2026

- Lint et TypeScript : réussis.
- Expo Doctor : 20/20 contrôles réussis. Bundles de production iOS, Android et web exportés avec succès.
- Jest iOS : **17 tests réussis** (services, intégration Expo Router, permissions).
- Jest Android : **18 tests réussis**, dont création du canal avant demande de permission et bouton Retour système (fermeture du panneau, puis retour à l’accueil sans boucle de redirection). Les modules natifs sont simulés. Le test spécifique Android est ignoré par la suite iOS.
- Contrôle natif Expo Go 58, iPhone 17 Pro / iOS 26 : création, erreur OTP/correction, prénom avec clavier, invitation/copie, confirmation, demande système, refus, ouverture/retour des réglages, « Plus tard », restauration après rechargement. Corrections du logo, des icônes et des contours de focus.
- APK Android : **recette en attente sur le téléphone du propriétaire**. Pas de SDK Android sur le Mac, espace insuffisant pour un émulateur.
- Build autonome iOS, icône et splash : contrôle après génération EAS.
- Grands caractères, lecteur d’écran et autres tailles : pas de recette exhaustive ; safe areas, défilement et libellés accessibles implémentés.

Ne déclarer le parcours entièrement validé qu’après les contrôles restants. Attendre la confirmation explicite du merge dans `Dev` avant de commencer le suivant.
