import { nicknameInitial } from '@unsaid/contracts';

export function initialOf(value: string): string {
  // Uppercasing can expand a single grapheme (ß → SS); keep the first displayed grapheme.
  return nicknameInitial(nicknameInitial(value).toLocaleUpperCase('fr'));
}
