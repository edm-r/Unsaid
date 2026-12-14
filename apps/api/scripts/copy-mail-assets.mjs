import { copyFile, mkdir } from 'node:fs/promises';
import { URL } from 'node:url';

const source = new URL('../src/mail/assets/unsaid-signature.png', import.meta.url);
const directory = new URL('../dist/mail/assets/', import.meta.url);
await mkdir(directory, { recursive: true });
await copyFile(source, new URL('unsaid-signature.png', directory));
