import { acceptInvitationSchema, emailSchema, nicknameInitial, nicknameSchema, opaqueTokenSchema, requestOtpSchema, setPartnerNicknameSchema } from '@unsaid/contracts';

describe('public input contracts', () => {
  it('normalizes login addresses without collapsing aliases or dots', () => {
    expect(emailSchema.parse('  First.Last+label@Example.COM  ')).toBe('first.last+label@example.com');
  });
  it('rejects undeclared identity and ownership fields', () => {
    expect(requestOtpSchema.safeParse({ email: 'a@example.test', userId: 'chosen' }).success).toBe(false);
    expect(setPartnerNicknameSchema.safeParse({ nickname: 'Chéri', expectedVersion: 0, targetUserId: 'self' }).success).toBe(false);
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
});
