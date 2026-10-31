import {
  createMockOnboardingService,
  DEMO_AUTH_CODE,
  DEMO_STORAGE_KEY,
  type DemoStorage,
} from "@/features/onboarding/mock-service";
import { destination, validEmail } from "@/features/onboarding/model";

function fixture() {
  const values = new Map<string, string>();
  const storage: DemoStorage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
  };
  let now = 1000;
  const service = createMockOnboardingService(storage, {
    delay: 0,
    now: () => now,
  });
  const signIn = async (email = "alex@example.com") =>
    service.verifyCode(
      await service.requestCode(email, "create"),
      DEMO_AUTH_CODE,
    );
  return {
    service,
    storage,
    values,
    signIn,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("simulated onboarding backend", () => {
  it("creates, names, pairs and restores the same space after restarting", async () => {
    const f = fixture();
    expect(await f.service.restore()).toBeNull();
    expect(destination(await f.signIn(" Alex@Example.com "))).toBe("/account");
    expect((await f.service.saveName("  Alex  ")).name).toBe("Alex");
    expect(destination(await f.service.restore())).toBe("/link");
    const partner = await f.service.checkInvitation(" s0leil ");
    const paired = await f.service.linkPartner(partner);
    expect(paired.partner?.name).toBe("Sam");
    expect(destination(paired)).toBe("/space");
    await f.service.saveNotificationChoice("later");
    expect(await createMockOnboardingService(f.storage).restore()).toEqual({
      ...paired,
      notifications: "later",
    });
  });

  it("keeps the invitation available through cancellation and does not link until confirmation", async () => {
    const f = fixture();
    await f.signIn();
    await f.service.saveName("Alex");
    const invite = await f.service.createInvitation();
    expect((await f.service.createInvitation()).invitationCode).toBe(
      invite.invitationCode,
    );
    const partner = await f.service.checkPendingInvitation();
    expect(partner?.name).toBe("Sam");
    expect((await f.service.restore())?.partner).toBeNull();
    await f.service.linkPartner(partner!);
    expect((await f.service.restore())?.invitationCode).toBeNull();
  });

  it("rejects an incorrect OTP, allows correction, and consumes it after use", async () => {
    const f = fixture();
    const challenge = await f.service.requestCode("alex@example.com", "create");
    await expect(
      f.service.verifyCode(challenge, "000000"),
    ).rejects.toMatchObject({ code: "code" });
    expect(await f.service.restore()).toBeNull();
    await f.service.verifyCode(challenge, DEMO_AUTH_CODE);
    await expect(
      f.service.verifyCode(challenge, DEMO_AUTH_CODE),
    ).rejects.toMatchObject({ code: "expired" });
  });

  it("enforces resend delay, invalidates an older challenge and expires the replacement", async () => {
    const f = fixture();
    const old = await f.service.requestCode("alex@example.com", "create");
    await expect(
      f.service.requestCode(old.email, "create"),
    ).rejects.toMatchObject({ code: "cooldown" });
    f.advance(30_001);
    const next = await f.service.requestCode(old.email, "create");
    await expect(
      f.service.verifyCode(old, DEMO_AUTH_CODE),
    ).rejects.toMatchObject({ code: "expired" });
    f.advance(600_000);
    await expect(
      f.service.verifyCode(next, DEMO_AUTH_CODE),
    ).rejects.toMatchObject({ code: "expired" });
  });

  it("rejects wrong invitation codes and linking without a checked candidate", async () => {
    const f = fixture();
    await f.signIn();
    await f.service.saveName("Alex");
    expect(await f.service.checkPendingInvitation()).toBeNull();
    await expect(f.service.checkInvitation("ERREUR")).rejects.toMatchObject({
      code: "invitation",
    });
    await expect(
      f.service.linkPartner({ id: "demo-sam", name: "Sam" }),
    ).rejects.toMatchObject({ code: "candidate" });
    expect((await f.service.restore())?.partner).toBeNull();
  });

  it("returns an existing unpaired account without asking for its name again", async () => {
    const f = fixture();
    await expect(
      f.service.requestCode("missing@example.com", "return"),
    ).rejects.toMatchObject({ code: "account" });
    const challenge = await f.service.requestCode(
      "retour@example.com",
      "return",
    );
    const session = await f.service.verifyCode(challenge, DEMO_AUTH_CODE);
    expect(session.name).toBe("Alex");
    expect(destination(session)).toBe("/link");
  });

  it("retains a paired profile on sign-out and isolates the next account", async () => {
    const f = fixture();
    await f.signIn();
    await f.service.saveName("Alex");
    await f.service.linkPartner(await f.service.checkInvitation("S0LEIL"));
    await f.service.signOut();
    expect(await f.service.restore()).toBeNull();
    const other = await f.signIn("other@example.com");
    expect(other.name).toBe("");
    expect(other.partner).toBeNull();
    await f.service.signOut();
    const returning = await f.signIn();
    expect(destination(returning)).toBe("/space");
  });

  it("does not report success or consume a code when persistence fails", async () => {
    const f = fixture();
    const challenge = await f.service.requestCode("alex@example.com", "create");
    const set = jest
      .spyOn(f.storage, "setItem")
      .mockRejectedValueOnce(new Error("Disk unavailable"));
    await expect(
      f.service.verifyCode(challenge, DEMO_AUTH_CODE),
    ).rejects.toThrow("Disk unavailable");
    expect(await f.service.restore()).toBeNull();
    await f.service.verifyCode(challenge, DEMO_AUTH_CODE);
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("serializes updates without losing the name or notification choice", async () => {
    const f = fixture();
    await f.signIn();
    await Promise.all([
      f.service.saveName("Alex"),
      f.service.saveNotificationChoice("denied"),
    ]);
    expect(await f.service.restore()).toMatchObject({
      name: "Alex",
      notifications: "denied",
    });
  });

  it("validates email, blank names and corrupt persistence", async () => {
    const f = fixture();
    expect(validEmail("abc")).toBe(false);
    expect(validEmail("a@b.fr")).toBe(true);
    await expect(f.service.requestCode("bad", "create")).rejects.toMatchObject({
      code: "email",
    });
    await f.signIn();
    await expect(f.service.saveName("   ")).rejects.toMatchObject({
      code: "name",
    });
    f.values.set(DEMO_STORAGE_KEY, "{broken");
    await expect(f.service.restore()).rejects.toMatchObject({
      code: "storage",
    });
  });
});
