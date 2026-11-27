import assert from 'node:assert/strict';
import test from 'node:test';
import { PINNED_CERTIFICATE_SHA256 as pinned, verifyPrintedSigner } from './certificate.mjs';

test('accepts only the actual signer digest, including uppercase and CRLF output', () => {
  assert.equal(verifyPrintedSigner(`Signer #1 certificate SHA-256 digest: ${pinned.toUpperCase()}\r\n`), pinned);
});

test('accepts the certificate line emitted by Android build-tools 37 apksigner', () => {
  assert.equal(verifyPrintedSigner(`V2 Signer: certificate SHA-256 digest: ${pinned}\nV2 Signer: public key SHA-256 digest: ${'0'.repeat(64)}\n`), pinned);
});

for (const [name, output] of [
  ['different historical identity', `Signer #1 certificate SHA-256 digest: ${'0'.repeat(64)}\n`],
  ['additional signer', `Signer #1 certificate SHA-256 digest: ${pinned}\nSigner #2 certificate SHA-256 digest: ${pinned}\n`],
  ['missing signer', 'Verified using v2 scheme: true\n'],
  ['untrusted source stamp alone', `Source Stamp Signer certificate SHA-256 digest: ${pinned}\n`],
  ['digest embedded inside other text', `untrusted: Signer #1 certificate SHA-256 digest: ${pinned}\n`],
  ['truncated digest', `Signer #1 certificate SHA-256 digest: ${pinned.slice(0, 63)}\n`],
]) test(`rejects ${name}`, () => assert.throws(() => verifyPrintedSigner(output)));
