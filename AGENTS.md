This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Project memory — agreed delivery workflow

These rules were explicitly requested by the project owner on 2026-10-31 and apply to every future session.

- The source of truth is the **V2** Figma file: https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=57-48. Follow its visual identity and UX faithfully, including copy, assets, interactions, and all alternate states. Do not implement from the archived V1 pages.
- Figma pages: `57:48` = identity and guidelines; `57:49` = complete journeys and prototype; `57:50` = components. Read the relevant design context and screenshots before implementing each journey.
- The integration branch is **`Dev`**, with that exact capitalization. Each journey has **one dedicated branch**, created from the up-to-date `origin/Dev`, for example `feat/01-entrer-dans-unsaid`. Keep infrastructure work on a dedicated branch too.
- Finish each journey end to end before starting another: all screens, navigation, interactions, form validation, loading, empty, error, cancellation and recovery states that apply to the journey.
- Test the full journey, validate its visual and behavioral fidelity against Figma on Android and iOS, and run lint and typecheck. Report any unverified behavior explicitly; never claim a journey is validated when checks are still missing.
- Commit the completed and validated work before moving on. Multiple focused commits on a journey branch are allowed and encouraged.
- Use **Conventional Commits**: `type(scope): description`, with prefixes such as `feat`, `fix`, `refactor`, `test`, `docs`, `style`, `perf`, `build`, `ci`, `chore` and `revert`. Use `!` or a `BREAKING CHANGE:` footer for breaking changes.
- **Standing merge authorization, updated by the owner on 2026-10-31:** the agent may create and merge this project's pull requests into `Dev` without asking the owner for additional merge confirmation. This supersedes the earlier rule requiring the owner to merge each journey personally and explicitly confirm it.
- At the end of each journey, complete implementation, tests and validation, commit the work, and report its branch, commits and validation results. Merge its PR only once the journey is ready and the PR checks have passed. Merge authorization does not waive the requirement to finish and validate the journey before moving on.
- After merging, fetch the remote, verify that the completed work is in `origin/Dev`, and create the next journey branch from the up-to-date `origin/Dev`. A separate owner confirmation of the merge is no longer required.
- **Automatic progression, explicitly requested on 2026-10-31:** once a journey and its PR are validated, all applicable tests have passed and the PR is merged into `Dev`, continue directly to the next Figma journey. Do not stop to request permission to continue. Keep the one-branch-per-journey sequence and report genuine blockers or missing validation accurately.
- **Local pipeline, explicitly requested on 2026-11-01:** GitHub Actions' free quota is exhausted. After EVERY merge into `Dev`, the agent must run `node scripts/build-dev.mjs --commit <full-merge-sha>` and verify its EAS results. The script fetches the GitHub revision into an isolated temporary checkout, installs locked dependencies, runs lint, typecheck and both test presets, then builds the Android APK and iOS Simulator app with EAS. The Mac launches and supervises the builds; compilation still happens on Expo's servers. GitHub workflows stay manual to avoid duplicate builds when quota returns.
- During this local-pipeline period, successful local checks with recorded commit/results replace unavailable GitHub-hosted checks. This does **not** waive native Android/iOS journey tests or visual validation. Document remaining checks accurately and do not merge an incomplete journey. Never mark a blocked GitHub run as successful.
- Build Android **APK** and an **iOS Simulator app** automatically after changes are merged into `Dev`, using the `preview` profile and Expo account **`merh`**. The owner explicitly chose simulator builds on 2026-10-31 because their Apple Developer membership is not active. The eventual goal is an **IPA for physical iPhones (internal distribution)**; `preview-device` is reserved for that switch once membership and signing are ready. Do not silently substitute a simulator build for an installable iPhone app. Keep signing credentials and access tokens outside Git.

CI prerequisite merged into `Dev` in PR #1 (8c315f0), confirmed by the owner on 2026-10-31. Journey 01, “Entrer dans Unsaid”, was delivered on `feat/01-entrer-dans-unsaid` (417e27a, 8c28580) and merged through PRs #2 and #3; the resulting `Dev` merge is c30f9ea. On 2026-10-31, the owner confirmed that the Android journey works and that PR #3 is merged, and granted the standing merge authorization above (recorded in PR #4, ddc16d9). Journey 02, “Messages · écrire, déposer, révéler”, including clarification, was validated on iOS and Android (4/4 native scenarios on each), then merged through PR #6 on 2026-11-01 (`77c2e89`; branch `feat/02-messages`, final commit `558247d`). The local build pipeline was delivered through PR #8 (`abac4e9`) after GitHub Actions quota was exhausted; its first Android and iOS Simulator builds both succeeded. Journey 03, “Journal”, was validated with 7/7 native scenarios on iOS and Android, lint, typecheck, 53 iOS and 56 Android unit/navigation tests, then merged through PR #9 on 2026-11-01 (`c8a45a1`; branch `codex/03-journal`, final commit `4b09dd4`). Its post-merge preview builds both succeeded for the exact merge SHA (Android `8b9d443b`, iOS Simulator `9f521fe0`). Journey 04, “Nos souvenirs”, was validated with 10/10 native scenarios and a real system photo-picker test on each platform, lint, typecheck, 73 iOS and 78 Android unit/navigation tests, then merged through PR #10 on 2026-11-01 (`9799fd9`; branch `codex/04-souvenirs`, final commit `619aaeb`). A test-only cold-start timeout correction followed in PR #11 (`605d16e`, commit `b763f06`), with the full fresh-checkout checks passing. The post-merge preview builds for exact Dev `605d16e` both succeeded (Android `bcdbbd0e`, iOS Simulator `a5d8f29b`). Journey 05, “Notre espace · activité et préférences”, was implemented on `codex/05-notre-espace` from verified Dev `605d16e` (PR #12; app commits `609e9b8` and `fd955d7`). On 2026-11-01, the exact `fd955d7` binaries passed 16/16 native scenarios on both iOS Simulator and Android, two additional native iOS notification-permission phases, visual review, lint, typecheck, 90 iOS and 96 Android unit/navigation tests, and 11 build-pipeline tests. Device settings were restored and verified. All five V2 frontend journeys are implemented with local simulated services; their coverage and validation limits are recorded in `docs/journeys/README.md` and each journey report. There is no sixth main journey in the verified V2 inventory. Before expanding scope, consult the latest Figma and owner instructions; do not infer authorization to implement or deploy a backend. The owner explicitly approved a complete frontend with simulated, testable services until a real backend is available. Never present simulations as real email delivery, remote messages or real cross-device pairing.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
