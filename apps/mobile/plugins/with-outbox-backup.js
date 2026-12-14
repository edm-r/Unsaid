const fs = require('node:fs/promises');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

// SecureStore is excluded explicitly because we own the backup rules.
// Also exclude the provisional SQLite path; the current DB lives under native noBackupFilesDir.
const exclusions = '    <exclude domain="file" path="SQLite/UnsaidOutbox"/>\n    <exclude domain="sharedpref" path="SecureStore"/>';
const legacyRules = `<?xml version="1.0" encoding="utf-8"?>\n<full-backup-content>\n${exclusions}\n</full-backup-content>\n`;
const extractionRules = `<?xml version="1.0" encoding="utf-8"?>\n<data-extraction-rules>\n  <cloud-backup>\n${exclusions}\n  </cloud-backup>\n  <device-transfer>\n${exclusions}\n  </device-transfer>\n</data-extraction-rules>\n`;
function withOutboxBackup(config) {
  config = withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    for (const [attribute, value, previous] of [
      ['android:fullBackupContent', '@xml/unsaid_backup_rules', '@xml/secure_store_backup_rules'],
      ['android:dataExtractionRules', '@xml/unsaid_data_extraction_rules', '@xml/secure_store_data_extraction_rules'],
    ]) {
      const current = app.$[attribute];
      if (current && current !== value && current !== previous) throw new Error('Conflicting Android backup rules');
      app.$[attribute] = value;
    }
    return mod;
  });
  config = withDangerousMod(config, ['android', async (mod) => {
    const directory = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, 'unsaid_backup_rules.xml'), legacyRules);
    await fs.writeFile(path.join(directory, 'unsaid_data_extraction_rules.xml'), extractionRules);
    return mod;
  }]);
  return config;
}

module.exports = withOutboxBackup;
module.exports.legacyRules = legacyRules;
module.exports.extractionRules = extractionRules;
