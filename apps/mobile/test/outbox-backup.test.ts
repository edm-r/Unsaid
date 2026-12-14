const { legacyRules, extractionRules } = jest.requireActual('../plugins/with-outbox-backup');

it('excludes DB plus all sidecars and SecureStore from both Android backup generations and transfer', () => {
  expect(legacyRules).toContain('<exclude domain="file" path="SQLite/UnsaidOutbox"/>');
  expect(legacyRules).toContain('<exclude domain="sharedpref" path="SecureStore"/>');
  for (const section of ['cloud-backup', 'device-transfer']) {
    const part = extractionRules.match(new RegExp(`<${section}>([\\s\\S]*?)</${section}>`))[1];
    expect(part).toContain('SQLite/UnsaidOutbox'); expect(part).toContain('SecureStore');
  }
});
