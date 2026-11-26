export const PINNED_CERTIFICATE_SHA256 = '56241e908758432ee13d954a7a34bd69980b0047079a96e8c80b4fa66d1ac628';

// apksigner has already verified the APK cryptographically before this whitelist check.
export function verifyPrintedSigner(output) {
  const signers = [...output.replaceAll('\r\n', '\n').matchAll(/^(?:Signer #\d+|V2 Signer:) certificate SHA-256 digest: ([a-fA-F0-9]{64})\s*$/gm)]
    .map((match) => match[1].toLowerCase());
  if (signers.length !== 1 || signers[0] !== PINNED_CERTIFICATE_SHA256) {
    throw new Error('APK signer does not equal the pinned historical certificate.');
  }
  return signers[0];
}
