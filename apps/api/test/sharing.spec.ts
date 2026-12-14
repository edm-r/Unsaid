import { randomUUID } from 'node:crypto';
import { coherentSchedule, scheduleChoices, scheduleNoteSchema, noteCardSchema } from '@unsaid/contracts';
import { effectiveVisibility, noteCard, type NoteMetadata } from '../src/notes/note-projection.js';

describe('explicit local-time choices and server-safe sharing projections', () => {
  it('rejects a DST gap instead of silently moving the promised time', () => {
    expect(scheduleChoices('2027-03-28T02:30', 'Europe/Paris')).toEqual([]);
    expect(scheduleNoteSchema.safeParse({ expectedVersion: 1, localDateTime: '2027-03-28T02:30',
      timeZone: 'Europe/Paris', offsetMinutes: 60, revealAt: '2027-03-28T01:30:00.000Z' }).success).toBe(false);
  });
  it('offers both explicit occurrences of a repeated local minute', () => {
    const choices = scheduleChoices('2027-10-31T02:30', 'Europe/Paris');
    expect(choices).toEqual([{ revealAt: '2027-10-31T00:30:00.000Z', offsetMinutes: 120 },
      { revealAt: '2027-10-31T01:30:00.000Z', offsetMinutes: 60 }]);
    for (const choice of choices) expect(scheduleNoteSchema.safeParse({ expectedVersion: 1,
      localDateTime: '2027-10-31T02:30', timeZone: 'Europe/Paris', ...choice }).success).toBe(true);
    expect(coherentSchedule({ localDateTime: '2027-10-31T02:30', timeZone: 'Europe/Paris',
      revealAt: choices[0]!.revealAt, offsetMinutes: 60 })).toBe(false);
  });
  it('handles non-hour offsets and rejects invalid dates, fixed offsets and forged instants', () => {
    expect(scheduleChoices('2027-02-01T12:00', 'Asia/Kathmandu')).toEqual([{ revealAt: '2027-02-01T06:15:00.000Z', offsetMinutes: 345 }]);
    for (const [local, zone] of [['2027-02-30T12:00', 'UTC'], ['2027-01-01T25:00', 'UTC'],
      ['2027-01-01T12:00', '+02:00'], ['2027-01-01T12:00', 'Invalid/Zone'], ['2027-01-01T12:00:00', 'UTC']]) {
      expect(scheduleChoices(local!, zone!)).toEqual([]);
    }
    expect(coherentSchedule({ localDateTime: '2027-02-01T12:00', timeZone: 'Asia/Kathmandu',
      offsetMinutes: 345, revealAt: '2027-02-01T06:15:00.001Z' })).toBe(false);
  });
  it('excludes every private field before the exact DB instant and opens even without materialization', () => {
    const due = new Date('2027-02-01T12:00:00Z'); const author = randomUUID(); const partner = randomUUID();
    const note: NoteMetadata = { id: randomUUID(), authorUserId: author, visibility: 'SCHEDULED', version: 2,
      createdAt: new Date(0), updatedAt: new Date(1), revealAt: due, discussion: { id: randomUUID() }, shareRequest: { createdAt: new Date(2) } };
    const op = randomUUID(); const content = 'PRIVATE_SENTINEL';
    const hidden = noteCard(note, partner, new Date(due.getTime() - 1), content, op);
    expect(hidden).toMatchObject({ visibility: 'SCHEDULED', discussionId: null, revealAt: due.toISOString() });
    for (const field of ['content', 'excerpt', 'operationId']) expect(hidden).not.toHaveProperty(field);
    expect(JSON.stringify(hidden)).not.toContain(content);
    expect(noteCardSchema.safeParse(hidden).success).toBe(true);
    const revealed = noteCard(note, partner, due, content, op);
    expect(revealed).toMatchObject({ visibility: 'SHARED', excerpt: content, discussionId: note.discussion!.id, shareRequest: null });
    expect(revealed).not.toHaveProperty('operationId');
    expect(noteCardSchema.safeParse(revealed).success).toBe(true);
    expect(effectiveVisibility(note, due)).toBe('SHARED');
    expect(note.visibility).toBe('SCHEDULED');
    expect(noteCard(note, author, new Date(0), content, op)).toMatchObject({ operationId: op, excerpt: content, discussionId: note.discussion!.id });
  });
});
