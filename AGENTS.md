This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Project memory — V3 delivery workflow

The owner explicitly reaffirmed the previous delivery mechanism on 2026-11-01. Keep these rules for every V3 session.

- V3 is a real frontend-and-backend implementation. Its technical and product reference is `unsaid-stack-technique-complete.md`, including the owner's decisions in section 16. The V3 UX starts at https://www.figma.com/design/dxjmrp6M7u3RjLW2S9v2MJ/Unsaid?node-id=242-1312. Read relevant Figma context, screenshots, components, copy, interactions and alternate states before each journey. Do not implement V3 from the archived V1 or delivered V2 journeys.
- On 2026-11-02 the owner explicitly requested stack version 2.3. Follow section 8.1 for offline delivery: initial note deposits and future chat sends enter a durable SQLCipher outbox only after explicit send, keep the same operation UUID, display only the small `rotate-cw-fading-clock` pending icon (its label is accessibility-only), and resume automatically when both Internet and the API are reachable. Preserve account/couple scope, encrypted minimal bootstrap, backup exclusions, revocation purges and pending-item logout confirmation. Unsubmitted drafts remain memory-only; edits of server notes and other online-only actions are never silently queued. Older network-error/manual-retry screens and tests do not validate this updated behavior. New native dependencies require complete new Android and iOS builds and native encryption validation; retain all existing branch, commit, review and merge gates.
- The V3 integration branch is `v3/base`, created from `main` at `088ba2ba6c792c9fd3138845bba40acc294b7832`. Preserve the previous V2 history on `Dev`. Use the up-to-date V3 integration branch for new V3 work; do not merge V3 into V2's `Dev` by habit.
- Each journey has one dedicated branch. Infrastructure also has a dedicated branch. Use names such as `codex/v3-00-infrastructure` and `codex/v3-01-connexion-liaison`. Reuse the active branch for focused follow-up commits on the same journey.
- Finish one journey end to end before starting the next: real API and persistence, all mobile screens, navigation, interactions, validation, loading, empty, error, cancellation and recovery states, permissions, concurrency and retries that apply. Unit-test doubles are allowed; never present a simulation as working email, pairing, synchronization or push delivery.
- Use Conventional Commits: `type(scope): description`, with `feat`, `fix`, `refactor`, `test`, `docs`, `style`, `perf`, `build`, `ci`, `chore` or `revert`. Use `!` or a `BREAKING CHANGE:` footer for breaking changes. Multiple focused commits per journey are encouraged.
- Run lint and typecheck, relevant unit tests, backend integration tests against the staging server, and full native Android/iOS journey tests. Validate visual and behavioral fidelity against V3 Figma. Native capabilities require appropriate real-device checks as specified by the stack. Report every missing validation explicitly; do not call an incomplete journey validated.
- Standing authorization remains in force: the agent may create and merge ready pull requests into the V3 integration branch without additional owner confirmation. Merge only after implementation and all applicable checks pass. Report the branch, commits and validation results.
- After merging, fetch the remote and verify the completed work is in `origin/v3/base`. Run the post-merge build mechanism and verify its results. Then create the next journey branch from that verified integration revision and continue automatically. Do not skip missing tests to advance.
- Preserve the build delivery mechanism: retrieve the exact GitHub revision in an isolated checkout, validate it, then produce an Android APK and an iOS Simulator app, account `merh`, profile `preview`. On 2026-11-02 the owner explicitly authorized local mobile builds because the free Expo build quota is exhausted, including a local container if necessary for mobile builds. Prefer EAS CLI local builds on macOS; iOS compilation requires the Mac/Xcode toolchain. This replaces the cloud-only build requirement, not the validation or post-merge gates. Keep signing credentials and tokens outside Git. A physical-iPhone IPA uses `preview-device` only once Apple Developer membership and signing are operational; a simulator build is not an installable iPhone IPA.
- GitHub Actions' free quota was exhausted in the preceding implementation. Until hosted checks are available, the agent must run the build launcher after every integration merge and record the exact commit, check results, actual executor and build outcomes. Successful recorded checks on the GitHub revision substitute for unavailable hosted checks; they never substitute for native or backend integration validation. Keep hosted workflows manual during this period to avoid duplicate builds.
- V3 uses pnpm workspaces: mobile under `apps/mobile`, backend under `apps/api`, future shared contracts under `packages/`. The Expo package version is in `apps/mobile/package.json`; route files live in `apps/mobile/src/app/`. Run root commands with Node 22 and `corepack pnpm`. Install mobile dependencies using Expo's SDK-compatible installer from `apps/mobile`.
- The build entry point is `scripts/build-integration.mjs`, with `preview` configuration in `apps/mobile/eas.json`. Run `corepack pnpm build:integration` after merging into `v3/base`; `--check-only --ref <branch>` validates a remote candidate. It must check the exact GitHub revision in an isolated checkout and record results outside Git. Local mode is the authorized default while cloud quota is unavailable. Reuse an existing local artifact only after verifying its recorded commit, configuration and SHA-256. Success requires a successful build process and verified installable artifacts for both platforms; a JavaScript export or a test-only repack does not prove a full local compilation. For any cloud build, require EAS `FINISHED` for the expected commit. Report the actual executor and provenance; never label a local build as an EAS cloud result.
- When the Mac lacks space for the full Android toolchain, use the explicit local-build executor `--platform android --android-executor aws` on the existing staging EC2. It keeps the same exact-revision checks and common artifact report, with an isolated, resource-limited mobile builder; it must not interrupt the API or expose its credentials. iOS still requires macOS/Xcode. An explicitly selected `--platform ios --constrained-ios` attempt uses the measured reduced starting budget and retains the disk-stop guard during installation, checks and compilation. These platform invocations may be sequential; the common report is complete only after both verified artifacts exist for the same commit. See `docs/operations/v3-android-ec2-builds.md` and `docs/operations/v3-mobile-builds.md`. Neither option waives validation or authorizes a new paid build service.
- Deploy the backend using `node scripts/deploy-staging.mjs --ref <branch>` from the repository root. It fetches GitHub, builds and tests the exact revision on EC2 in an isolated Compose project, then updates staging without deleting its data volumes. The server verifies its EC2 identity before container commands. Product journeys must add their actual migrations and integration coverage; infrastructure health probes do not validate product behavior.
- All backend containers, service deployments and integration tests run on the AWS server. Never use local PostgreSQL/Redis as a substitute for remote validation. The owner's 2026-11-02 exception permits local containers only if needed for mobile builds; it does not move the backend or its integration tests to the Mac. Local editing, static checks and mobile device/simulator tooling remain distinct from server deployment. Use isolated test data and databases on staging; never run destructive tests against production.
- The chosen hosting is AWS EC2 plus private S3, with Docker Compose, Caddy, NestJS/API and worker, PostgreSQL/Prisma, Redis/BullMQ. Do not substitute ECS, Kubernetes or Firebase application services. Expo's Android push transport through FCM is the explicit exception described in the stack.
- Staging uses Elastic IP `13.62.247.76` and bucket `unsaid-v3-staging-media`; the EC2 instance profile is named `unsaid`. The owner chose the IP without a domain for now. Keep HTTPS with a publicly trusted IP certificate and automated renewal; do not disable mobile TLS verification or send session credentials over plaintext HTTP.
- The provided SSH key stays outside the repository. Never copy its content, AWS credentials, SMTP secrets, refresh tokens or signed URLs into Git, logs or the chat. Prefer the EC2 instance role for AWS access.
- Staging administration uses SSH through AWS Session Manager by default, via `scripts/ssh-staging.mjs`, targeting `i-0d3fd959ec7d5adea` in `eu-north-1`. This avoids source-IP allowlists when the Mac changes networks. Keep the existing private key, strict host-key verification and the public TCP22 ingress closed. Deployment and Gmail configuration share this transport. AWS connector authentication and local `aws login` are separate; renew an expired CLI session interactively, without sharing credentials. Direct SSH is an explicit emergency option only, never an automatic fallback or a reason to open port22 to the Internet. See `docs/operations/v3-ssm-access.md`.
- The owner selected `unsaid031@gmail.com` as the transactional-email sender on 2026-11-01. Gmail/Nodemailer credentials must be configured outside the chat and repository, on the server; the address alone does not mean email delivery is operational.
- Gmail authentication uses the owner's chosen dedicated Google app password (not the main account password). Configure it interactively through `python3 scripts/configure-gmail.py`; it is transferred through SSH stdin and stored only in the server secret file. Never request or display it in chat.
- For journey 01, the owner will manually enter the codes received on the two test addresses supplied in the conversation. For subsequent tests, the owner explicitly authorizes temporary backend OTP capture for those test accounts. Keep capture operator-only over SSH, bounded to the declared test accounts/run, with no public endpoint or plaintext OTP in logs/artifacts. Backend capture does not prove inbox delivery; preserve the first real receipt validation.

The V3 infrastructure is delivered through `codex/v3-00-infrastructure` and PR #13 into `v3/base`. The server is reached over SSH as `ubuntu`, in `eu-north-1`. API, worker, PostgreSQL, Redis and Caddy run on EC2; HTTPS on the public IP and the encrypted active root disk have been verified. Server configuration, validation evidence, retained migration copies and remaining operational prerequisites are recorded in `docs/operations/v3-staging-server.md`. Check Git/PR state before advancing to the next journey; a prepared PR is not a merged PR.

Journey 02 (private notes and stack 2.3 encrypted offline deposits) was delivered through PR #15 on 2026-11-02 at `4d734071bcd5739cd3054ceacbbcaf6a5f36efbc`. The exact revision passed 360 local checks, 53 AWS integration tests, full Android/iOS builds, 14 native Maestro flows and scoped offline/restart/logout-purge checks. The post-merge launcher verified both artifacts on `origin/v3/base`. Journey 03 starts from that revision on `codex/v3-03-partages`, covering immediate/scheduled sharing and synchronization. See `docs/validation/v3-02-notes-privees.md`; do not restart old failed build attempts from historical sections.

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

Project override (owner instruction, 2026-11-02): use local mobile builds while the Expo cloud quota is exhausted, preserving exact GitHub revisions, native validation and the post-merge launcher. Local build containers are allowed if necessary; backend containers and integration tests remain on AWS. The general cloud instructions below remain relevant when cloud builds are explicitly selected again.

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
