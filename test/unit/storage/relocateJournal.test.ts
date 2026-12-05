// The relocation journal: shape checks, the 30 day prune, one record per pair, and when a record still explains the target.
import * as assert from 'node:assert/strict';
import {
  explainsTarget,
  JOURNAL_MAX_AGE_MS,
  parseJournal,
  RelocateJournalBook,
  serializeJournal,
  type NewRelocationRecord,
} from '../../../src/core/storage/relocateJournal';
import { openRelocateJournal, RELOCATE_JOURNAL_KEY } from '../../../src/storage/journalMemento';
import { RecordingLog } from './fakeFileSystem';
import { bookmark } from './helpers';

const NOW = Date.UTC(2026, 11, 1);
const A = bookmark('0000000a', { projectRoot: '/w/moved', path: '/w/moved/a.ts', line: 1, lineText: 'a', label: 'first' });

/** A record for a pair, with A copied under another id. */
function record(source = '/s/alpha.json', target = '/t/moved.json', extra: Partial<NewRelocationRecord> = {}): NewRelocationRecord {
  return { source, target, copied: [A], idsInTarget: new Map([[A.id, '0000000b']]), ...extra };
}

/** A journal over a variable, with the clock at `time`. Returns the journal and a way to read and replace the stored value. */
function journalAt(time: number, initial?: unknown): { book: RelocateJournalBook; stored: () => unknown; clock: { time: number } } {
  let stored = initial;
  const clock = { time };
  const book = new RelocateJournalBook(
    {
      read: () => stored,
      write: (value) => {
        stored = value;
      },
    },
    () => clock.time,
  );
  return { book, stored: () => stored, clock };
}

describe('Relocation journal: records', () => {
  it('gives back what was set, with its bookmarks and id map', async () => {
    const { book } = journalAt(NOW);
    await book.set(record());
    const found = book.get('/s/alpha.json', '/t/moved.json');
    assert.deepEqual(found?.copied, [A]);
    assert.deepEqual([...(found?.idsInTarget ?? [])], [[A.id, '0000000b']]);
    assert.equal(found?.savedAt, NOW);
  });

  it('keeps one record per pair: a new set replaces the earlier one', async () => {
    const { book, stored } = journalAt(NOW);
    await book.set(record());
    await book.set(record('/s/alpha.json', '/t/moved.json', { copied: [] }));
    assert.equal(parseJournal(stored()).length, 1);
    assert.deepEqual(book.get('/s/alpha.json', '/t/moved.json')?.copied, []);
  });

  it('keeps records of different pairs apart', async () => {
    const { book } = journalAt(NOW);
    await book.set(record('/s/alpha.json', '/t/one.json'));
    await book.set(record('/s/alpha.json', '/t/two.json'));
    assert.notEqual(book.get('/s/alpha.json', '/t/one.json'), undefined);
    assert.notEqual(book.get('/s/alpha.json', '/t/two.json'), undefined);
  });

  it('survives the JSON the value goes through in the editor', async () => {
    const { book, stored } = journalAt(NOW);
    await book.set(record());
    const again = journalAt(NOW, JSON.parse(JSON.stringify(stored())));
    assert.deepEqual(again.book.get('/s/alpha.json', '/t/moved.json')?.copied, [A]);
  });

  it('drops the records of a source except the one for the kept target', async () => {
    const { book } = journalAt(NOW);
    await book.set(record('/s/alpha.json', '/t/one.json'));
    await book.set(record('/s/alpha.json', '/t/two.json'));
    await book.set(record('/s/other.json', '/t/one.json'));
    await book.drop('/s/alpha.json', '/t/two.json');
    assert.equal(book.get('/s/alpha.json', '/t/one.json'), undefined);
    assert.notEqual(book.get('/s/alpha.json', '/t/two.json'), undefined);
    assert.notEqual(book.get('/s/other.json', '/t/one.json'), undefined);
  });

  it('drops every record of a source when no target is kept', async () => {
    const { book } = journalAt(NOW);
    await book.set(record('/s/alpha.json', '/t/one.json'));
    await book.set(record('/s/alpha.json', '/t/two.json'));
    await book.drop('/s/alpha.json');
    assert.equal(book.get('/s/alpha.json', '/t/one.json'), undefined);
    assert.equal(book.get('/s/alpha.json', '/t/two.json'), undefined);
  });
});

describe('Relocation journal: malformed values', () => {
  const good = serializeJournal([{ ...record(), savedAt: NOW }]) as unknown[];
  const goodRaw = good[0] as Record<string, unknown>;
  const malformed: [string, unknown][] = [
    ['not a list', { source: 'a' }],
    ['an entry that is not an object', 'x'],
    ['no source', { ...goodRaw, source: undefined }],
    ['an empty target', { ...goodRaw, target: '' }],
    ['a savedAt that is not a number', { ...goodRaw, savedAt: 'now' }],
    ['copied that is not a list', { ...goodRaw, copied: {} }],
    ['a copied bookmark without a line', { ...goodRaw, copied: [{ ...A, line: undefined }] }],
    ['a copied bookmark with an unknown color', { ...goodRaw, copied: [{ ...A, color: 'pink' }] }],
    ['an id pair of the wrong length', { ...goodRaw, ids: [['a']] }],
    ['an id pair with a number', { ...goodRaw, ids: [['a', 1]] }],
  ];

  for (const [name, raw] of malformed) {
    it(`ignores ${name}`, () => {
      assert.deepEqual(parseJournal(Array.isArray(raw) || name === 'not a list' ? raw : [raw]), []);
    });
  }

  it('keeps the good record next to a malformed one', () => {
    assert.equal(parseJournal([...good, 'junk']).length, 1);
  });

  it('removes malformed entries from the stored value on the next prune and counts them', async () => {
    const { book, stored } = journalAt(NOW, [...good, 'junk']);
    assert.equal(await book.prune(NOW), 1);
    assert.equal((stored() as unknown[]).length, 1);
  });
});

describe('Relocation journal: age', () => {
  it('prunes a record older than 30 days', async () => {
    const { book, clock } = journalAt(NOW - JOURNAL_MAX_AGE_MS - 1);
    await book.set(record());
    clock.time = NOW;
    assert.equal(await book.prune(NOW), 1);
    assert.equal(book.get('/s/alpha.json', '/t/moved.json'), undefined);
  });

  it('keeps a record younger than 30 days', async () => {
    const { book } = journalAt(NOW - JOURNAL_MAX_AGE_MS + 1000);
    await book.set(record());
    assert.equal(await book.prune(NOW), 0);
    assert.notEqual(book.get('/s/alpha.json', '/t/moved.json'), undefined);
  });

  it('prunes only the old record of two', async () => {
    const { book, clock } = journalAt(NOW - JOURNAL_MAX_AGE_MS - 1);
    await book.set(record('/s/old.json'));
    clock.time = NOW - 1000;
    await book.set(record('/s/young.json'));
    assert.equal(await book.prune(NOW), 1);
    assert.equal(book.get('/s/old.json', '/t/moved.json'), undefined);
    assert.notEqual(book.get('/s/young.json', '/t/moved.json'), undefined);
  });
});

describe('Relocation journal: does the target explain the record', () => {
  const stored = { ...record(), savedAt: NOW };
  const copy = { ...A, id: '0000000b' };

  it('holds when a copy is in the target under its mapped id with its content', () => {
    assert.equal(explainsTarget(stored, [bookmark('000000f1'), copy]), true);
  });

  it('fails when the target holds no copy', () => {
    assert.equal(explainsTarget(stored, [bookmark('000000f1')]), false);
  });

  it('fails when the mapped id holds other content', () => {
    assert.equal(explainsTarget(stored, [{ ...copy, label: 'changed' }]), false);
  });

  it('holds when another copy of the record is still unchanged', () => {
    const second = { ...A, id: '0000000c', line: 5 };
    const two = { ...stored, copied: [A, second], idsInTarget: new Map([[A.id, '0000000b'], [second.id, '0000000d']]) };
    assert.equal(explainsTarget(two, [{ ...copy, label: 'changed' }, { ...second, id: '0000000d' }]), true);
  });
});

/** The editor's `globalState` as `openRelocateJournal` takes it. */
type Memento = Parameters<typeof openRelocateJournal>[0];

/** A `globalState` in memory. */
class MemoryMemento implements Memento {
  private readonly values = new Map<string, unknown>();

  keys(): readonly string[] {
    return [...this.values.keys()];
  }

  get<T>(key: string): T | undefined;
  get<T>(key: string, defaultValue: T): T;
  get<T>(key: string, defaultValue?: T): T | undefined {
    return this.values.has(key) ? (this.values.get(key) as T) : defaultValue;
  }

  async update(key: string, value: unknown): Promise<void> {
    this.values.set(key, value);
  }
}

/** Lets the journal's prune, which `openRelocateJournal` starts without waiting, finish and log. */
async function afterOpen(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe('Relocation journal: opening it over globalState', () => {
  const old = { ...record('/s/old.json'), savedAt: NOW - JOURNAL_MAX_AGE_MS - 1 };
  const young = { ...record('/s/young.json'), savedAt: NOW - 1000 };

  /** A `globalState` holding one record older than 30 days and one younger, opened at `NOW`. */
  async function opened(): Promise<{ state: MemoryMemento; log: RecordingLog; journal: ReturnType<typeof openRelocateJournal> }> {
    const state = new MemoryMemento();
    await state.update(RELOCATE_JOURNAL_KEY, serializeJournal([old, young]));
    const log = new RecordingLog();
    const journal = openRelocateJournal(state, log, NOW);
    await afterOpen();
    return { state, log, journal };
  }

  it('drops the record older than 30 days from the stored value', async () => {
    const { state } = await opened();
    assert.deepEqual(
      parseJournal(state.get(RELOCATE_JOURNAL_KEY)).map((found) => found.source),
      ['/s/young.json'],
    );
  });

  it('keeps the younger record readable through the journal', async () => {
    const { journal } = await opened();
    assert.notEqual(journal.get('/s/young.json', '/t/moved.json'), undefined);
    assert.equal(journal.get('/s/old.json', '/t/moved.json'), undefined);
  });

  it('logs one line about what it dropped', async () => {
    const { log } = await opened();
    assert.equal(log.infos.length, 1, JSON.stringify(log.infos));
    assert.match(log.infos[0] ?? '', /relocation journal/);
  });

  it('logs nothing when nothing is old', async () => {
    const state = new MemoryMemento();
    await state.update(RELOCATE_JOURNAL_KEY, serializeJournal([young]));
    const log = new RecordingLog();
    openRelocateJournal(state, log, NOW);
    await afterOpen();
    assert.deepEqual([...log.infos, ...log.warnings, ...log.errors], []);
  });
});
