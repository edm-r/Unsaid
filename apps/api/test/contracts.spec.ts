import { acceptInvitationSchema, confirmSeparationSchema, coupleLifecycleChangedSchema, coupleSeparationStateSchema,
  emailSchema, nicknameInitial, nicknameSchema, opaqueTokenSchema, requestOtpSchema, separationSummarySchema, setPartnerNicknameSchema } from '@unsaid/contracts';

describe('public input contracts', () => {
  it('normalizes login addresses without collapsing aliases or dots', () => {
    expect(emailSchema.parse('  First.Last+label@Example.COM  ')).toBe('first.last+label@example.com');
  });
  it('rejects undeclared identity and ownership fields', () => {
    expect(requestOtpSchema.safeParse({ email: 'a@example.test', userId: 'chosen' }).success).toBe(false);
    expect(setPartnerNicknameSchema.safeParse({ coupleId: 'b7f9a93d-95a2-414d-9239-9308e0e77239', nickname: 'Chéri', expectedVersion: 0, targetUserId: 'self' }).success).toBe(false);
  });
  it('requires a target couple for a nickname so delayed commands cannot follow a new cycle', () => {
    expect(setPartnerNicknameSchema.safeParse({ nickname: 'Chéri', expectedVersion: 0 }).success).toBe(false);
    expect(setPartnerNicknameSchema.parse({ coupleId: 'b7f9a93d-95a2-414d-9239-9308e0e77239', nickname: 'Chéri', expectedVersion: 0 }).coupleId).toBe('b7f9a93d-95a2-414d-9239-9308e0e77239');
  });
  it('normalizes six ASCII invitation characters', () => {
    expect(acceptInvitationSchema.parse({ code: ' ab3d0f ' })).toEqual({ code: 'AB3D0F' });
    expect(acceptInvitationSchema.safeParse({ code: 'АB3D0F' }).success).toBe(false); // Cyrillic A.
  });
  it('normalizes decomposed letters and counts graphemes', () => {
    expect(nicknameSchema.parse('Che\u0301ri')).toBe('Chéri');
    expect(nicknameInitial('E\u0301toile')).toBe('É');
    expect(nicknameSchema.safeParse('é'.repeat(30)).success).toBe(true);
    expect(nicknameSchema.safeParse('é'.repeat(31)).success).toBe(false);
  });
  it.each(['', 'Mon chéri', 'Alice2', 'Chéri!', '😀', '\u0301', 'A\u200b', 'A\nB'])('rejects an invalid nickname', (value) => {
    expect(nicknameSchema.safeParse(value).success).toBe(false);
  });
  it('accepts only the opaque token wire format', () => {
    expect(opaqueTokenSchema.safeParse('a'.repeat(43)).success).toBe(true);
    expect(opaqueTokenSchema.safeParse('secret?token=anything').success).toBe(false);
  });
  it('requires the exact explicit unilateral separation agreement and rejects a fabricated second consent', () => {
    const input = { consentVersion: 1, confirmSeparation: true };
    expect(confirmSeparationSchema.parse(input)).toEqual(input);
    for (const value of [{ ...input, confirmSeparation: false }, { ...input, consentVersion: 2 },
      { ...input, secondUserId: 'other' }, { ...input, confirmDeletion: true }, {}]) {
      expect(confirmSeparationSchema.safeParse(value).success).toBe(false);
    }
  });
  it('keeps separation state, solo summary and lifecycle hint content-free and distinct', () => {
    const coupleId = 'b7f9a93d-95a2-414d-9239-9308e0e77239'; const endedAt = '2026-11-25T22:00:00.000Z';
    expect(coupleSeparationStateSchema.parse({ state: 'LINKED', consentVersion: 1 }).state).toBe('LINKED');
    expect(coupleSeparationStateSchema.parse({ state: 'ENDED', consentVersion: 1, endedAt }).state).toBe('ENDED');
    expect(separationSummarySchema.parse({ coupleId, endedAt })).toEqual({ coupleId, endedAt });
    expect(coupleLifecycleChangedSchema.parse({ coupleId, state: 'ENDED' })).toEqual({ coupleId, state: 'ENDED' });
    expect(coupleLifecycleChangedSchema.safeParse({ coupleId, state: 'ENDED', code: 'SECRET' }).success).toBe(false);
    expect(coupleSeparationStateSchema.safeParse({ state: 'ENDED', consentVersion: 1 }).success).toBe(false);
    expect(separationSummarySchema.safeParse({ coupleId, endedAt, partnerId: 'other' }).success).toBe(false);
  });
});
