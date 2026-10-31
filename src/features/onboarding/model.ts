export type EntryMode = "create" | "return";
export type NotificationChoice = "unasked" | "granted" | "denied" | "later";

export type Session = {
  email: string;
  name: string;
  invitationCode: string | null;
  partner: { id: string; name: string } | null;
  notifications: NotificationChoice;
};

export type Challenge = {
  id: string;
  email: string;
  expiresAt: number;
  resendAt: number;
};
export type Partner = { id: string; name: string };

export interface OnboardingService {
  restore(): Promise<Session | null>;
  requestCode(email: string, mode: EntryMode): Promise<Challenge>;
  verifyCode(challenge: Challenge, code: string): Promise<Session>;
  saveName(name: string): Promise<Session>;
  createInvitation(): Promise<Session>;
  checkInvitation(code: string): Promise<Partner>;
  checkPendingInvitation(): Promise<Partner | null>;
  linkPartner(partner: Partner): Promise<Session>;
  saveNotificationChoice(choice: NotificationChoice): Promise<Session>;
  signOut(): Promise<void>;
}

export class OnboardingError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "OnboardingError";
  }
}

export function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

export function validEmail(value: string) {
  return (
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(value))
  );
}

export function normalizeName(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export function errorMessage(error: unknown) {
  return error instanceof OnboardingError
    ? error.message
    : "La connexion a été interrompue. Tes informations sont conservées. Réessaie.";
}

export function destination(session: Session | null) {
  if (!session) return "/" as const;
  if (!session.name) return "/account" as const;
  return session.partner ? ("/space" as const) : ("/link" as const);
}
