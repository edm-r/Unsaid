import {
  type Challenge,
  type EntryMode,
  type NotificationChoice,
  type OnboardingService,
  OnboardingError,
  type Partner,
  type Session,
  normalizeEmail,
  normalizeName,
  validEmail,
} from "./model";

export interface DemoStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

type Database = {
  version: 1;
  activeEmail: string | null;
  accounts: Record<string, Session>;
};
export const DEMO_STORAGE_KEY = "unsaid.demo.onboarding.v1";
export const DEMO_AUTH_CODE = "148926";
export const DEMO_INVITATION_CODE = "S0LEIL";
const sam: Partner = { id: "demo-sam", name: "Sam" };

function newAccount(email: string): Session {
  return {
    email,
    name: "",
    invitationCode: null,
    partner: null,
    notifications: "unasked",
  };
}

function initialDatabase(): Database {
  return {
    version: 1,
    activeEmail: null,
    accounts: {
      "retour@example.com": {
        ...newAccount("retour@example.com"),
        name: "Alex",
      },
    },
  };
}

/** Local, explicitly simulated backend. No email, remote account or shared space is created.
 * The API boundary is injectable; a production adapter must replace this entire implementation.
 */
export function createMockOnboardingService(
  storage: DemoStorage,
  { delay = 350, now = Date.now }: { delay?: number; now?: () => number } = {},
): OnboardingService {
  let challenge: Challenge | null = null;
  let nextChallenge = 0;
  let candidate: Partner | null = null;
  // Serialize writes so a slow persistence operation cannot overwrite a later one.
  let queue: Promise<unknown> = Promise.resolve();
  const pause = () =>
    new Promise<void>((resolve) => setTimeout(resolve, delay));
  const read = async (): Promise<Database> => {
    const raw = await storage.getItem(DEMO_STORAGE_KEY);
    if (!raw) return initialDatabase();
    try {
      const value = JSON.parse(raw);
      if (
        value.version !== 1 ||
        !value.accounts ||
        typeof value.accounts !== "object" ||
        (value.activeEmail !== null && typeof value.activeEmail !== "string")
      )
        throw new Error();
      for (const [email, account] of Object.entries(value.accounts) as [
        string,
        Session,
      ][]) {
        if (
          !account ||
          account.email !== email ||
          typeof account.name !== "string" ||
          !["unasked", "granted", "denied", "later"].includes(
            account.notifications,
          ) ||
          (account.invitationCode !== null &&
            typeof account.invitationCode !== "string") ||
          (account.partner !== null &&
            (typeof account.partner?.id !== "string" ||
              typeof account.partner?.name !== "string"))
        )
          throw new Error();
      }
      return value;
    } catch {
      throw new OnboardingError(
        "storage",
        "La session enregistrée est illisible. Réessaie après avoir relancé l’application.",
      );
    }
  };
  const active = (db: Database) => {
    const session = db.activeEmail ? db.accounts[db.activeEmail] : null;
    if (!session)
      throw new OnboardingError(
        "session",
        "Reconnecte-toi pour retrouver ton espace.",
      );
    return session;
  };
  const mutate = <T>(operation: (db: Database) => T): Promise<T> => {
    const task = queue.then(async () => {
      await pause();
      const db = await read();
      const result = operation(db);
      await storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(db));
      return result;
    });
    queue = task.catch(() => undefined);
    return task;
  };
  return {
    async restore() {
      await queue;
      const db = await read();
      return db.activeEmail ? (db.accounts[db.activeEmail] ?? null) : null;
    },
    async requestCode(value: string, mode: EntryMode) {
      await pause();
      const email = normalizeEmail(value);
      if (!validEmail(email))
        throw new OnboardingError(
          "email",
          "Vérifie ton adresse e-mail pour recevoir le code.",
        );
      const db = await read();
      if (mode === "return" && !db.accounts[email]) {
        throw new OnboardingError(
          "account",
          "Aucun compte de démonstration ne correspond à cette adresse. Crée ton espace ou utilise retour@example.com.",
        );
      }
      if (challenge?.email === email && challenge.resendAt > now()) {
        throw new OnboardingError(
          "cooldown",
          "Patiente quelques instants avant de demander un nouveau code.",
        );
      }
      challenge = {
        id: String(++nextChallenge),
        email,
        expiresAt: now() + 600_000,
        resendAt: now() + 30_000,
      };
      return { ...challenge };
    },
    verifyCode(attempt, code) {
      return mutate((db) => {
        if (
          !challenge ||
          challenge.id !== attempt.id ||
          challenge.email !== attempt.email ||
          challenge.expiresAt <= now()
        ) {
          throw new OnboardingError(
            "expired",
            "Ce code a expiré. Demande un nouveau code pour continuer.",
          );
        }
        if (code !== DEMO_AUTH_CODE)
          throw new OnboardingError(
            "code",
            "Ce code n’est pas valide. Vérifie les chiffres ou demande un nouveau code.",
          );
        const session = db.accounts[attempt.email] ?? newAccount(attempt.email);
        db.accounts[attempt.email] = session;
        db.activeEmail = attempt.email;
        return session;
      }).then((session) => {
        challenge = null;
        candidate = null;
        return session;
      });
    },
    saveName(value) {
      return mutate((db) => {
        const name = normalizeName(value);
        if (!name || name.length > 40)
          throw new OnboardingError(
            "name",
            "Indique ton prénom (40 caractères maximum).",
          );
        const session = active(db);
        session.name = name;
        return session;
      });
    },
    createInvitation() {
      return mutate((db) => {
        const session = active(db);
        if (!session.name)
          throw new OnboardingError(
            "profile",
            "Ajoute ton prénom avant d’inviter ton partenaire.",
          );
        if (session.partner)
          throw new OnboardingError("linked", "Vos espaces sont déjà reliés.");
        session.invitationCode ??= DEMO_INVITATION_CODE;
        return session;
      });
    },
    async checkInvitation(code) {
      await pause();
      const session = active(await read());
      if (session.partner)
        throw new OnboardingError("linked", "Vos espaces sont déjà reliés.");
      if (code.trim().toUpperCase() !== DEMO_INVITATION_CODE) {
        candidate = null;
        throw new OnboardingError(
          "invitation",
          "Ce code ne correspond à aucune invitation disponible. Vérifie-le avec Sam et réessaie.",
        );
      }
      candidate = sam;
      return sam;
    },
    async checkPendingInvitation() {
      await pause();
      const session = active(await read());
      // The second participant is simulated. No real partner is contacted.
      candidate = session.invitationCode ? sam : null;
      return candidate;
    },
    linkPartner(partner) {
      return mutate((db) => {
        const session = active(db);
        if (!session.name || !candidate || candidate.id !== partner.id)
          throw new OnboardingError(
            "candidate",
            "Vérifie le code de ton partenaire avant de relier vos espaces.",
          );
        if (session.partner && session.partner.id !== partner.id)
          throw new OnboardingError(
            "linked",
            "Ton espace est déjà relié à un autre compte.",
          );
        session.partner = { ...candidate };
        session.invitationCode = null;
        return session;
      });
    },
    saveNotificationChoice(choice: NotificationChoice) {
      return mutate((db) => {
        const session = active(db);
        session.notifications = choice;
        return session;
      });
    },
    signOut() {
      return mutate((db) => {
        db.activeEmail = null;
      }).then(() => {
        candidate = null;
        challenge = null;
      });
    },
  };
}
