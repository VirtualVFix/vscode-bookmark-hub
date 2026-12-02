// Texts of side bar rows, the view message and the Clear question.
import * as assert from 'node:assert/strict';
import { bookmarkDescription, bookmarkRowLabel, bookmarkTooltip, clearQuestion, fileRowText, filterMessage, positionText, relocateSkippedText } from '../../../src/core/sideBar/rows';
import { mark, project } from './helpers';

const alpha = project('alpha');
// Line 12, column 5 when shown 1-based.
const labeled = mark(alpha, 'b1', 'src/main.ts', 11, { column: 4, label: 'Parse config', lineText: 'const options = read();' });
const unlabeled = mark(alpha, 'b2', 'src/main.ts', 11, { column: 4, lineText: 'const options = read();' });

describe('bookmarkRowLabel', () => {
  it('shows the label of a labeled bookmark', () => {
    assert.equal(bookmarkRowLabel(labeled), 'Parse config');
  });

  it('shows the line text of an unlabeled bookmark', () => {
    assert.equal(bookmarkRowLabel(unlabeled), 'const options = read();');
  });

  it('shows "Line N", 1-based, when there is no label and the line text is empty', () => {
    assert.equal(bookmarkRowLabel(mark(alpha, 'b3', 'src/main.ts', 12, { lineText: '' })), 'Line 13');
  });
});

describe('positionText', () => {
  it('shows line and column, both 1-based', () => {
    assert.equal(positionText(labeled), '12:5');
  });

  it('shows 1:1 for the start of a file', () => {
    assert.equal(positionText(mark(alpha, 'b3', 'a.ts', 0, { column: 0 })), '1:1');
  });
});

describe('bookmarkDescription', () => {
  it('tree view: shows the position', () => {
    assert.equal(bookmarkDescription(labeled, { viewAsList: false, hidePosition: false }), '12:5');
  });

  it('tree view with Hide Position: shows nothing', () => {
    assert.equal(bookmarkDescription(labeled, { viewAsList: false, hidePosition: true }), '');
  });

  it("list view: shows the file's base name and the position", () => {
    assert.equal(bookmarkDescription(labeled, { viewAsList: true, hidePosition: false }), 'main.ts 12:5');
  });

  it("list view with Hide Position: shows only the file's base name", () => {
    assert.equal(bookmarkDescription(labeled, { viewAsList: true, hidePosition: true }), 'main.ts');
  });
});

describe('bookmarkTooltip', () => {
  it('shows the label, the 1-based path:line:column and the line text, one per line', () => {
    assert.equal(bookmarkTooltip(labeled), 'Parse config\n/w/alpha/src/main.ts:12:5\nconst options = read();');
  });

  it('leaves out the line text line when the line text is empty', () => {
    assert.equal(bookmarkTooltip({ ...unlabeled, lineText: '' }), '/w/alpha/src/main.ts:12:5');
  });

  it('leaves out the label line for an unlabeled bookmark', () => {
    assert.equal(bookmarkTooltip(unlabeled), '/w/alpha/src/main.ts:12:5\nconst options = read();');
  });
});

describe('fileRowText', () => {
  it('shows the base name and the folder relative to the project', () => {
    assert.deepEqual(fileRowText('/w/alpha/src/main.ts', '/w/alpha', '/'), { label: 'main.ts', description: 'src' });
  });

  it('shows an empty description for a file at the project root', () => {
    assert.deepEqual(fileRowText('/w/alpha/README.md', '/w/alpha', '/'), { label: 'README.md', description: '' });
  });

  it('shows every folder level for a nested file', () => {
    assert.deepEqual(fileRowText('/w/alpha/src/core/deep/parse.ts', '/w/alpha', '/'), { label: 'parse.ts', description: 'src/core/deep' });
  });

  it('shows the absolute folder for a file outside the project', () => {
    assert.deepEqual(fileRowText('/w/outside/notes/shared.txt', '/w/alpha', '/'), { label: 'shared.txt', description: '/w/outside/notes' });
  });

  it('treats a sibling folder that starts with the root name as outside the project', () => {
    assert.deepEqual(fileRowText('/w/alpha2/src/a.ts', '/w/alpha', '/'), { label: 'a.ts', description: '/w/alpha2/src' });
  });

  it('uses the given separator for Windows paths', () => {
    assert.deepEqual(fileRowText('C:\\w\\alpha\\src\\main.ts', 'C:\\w\\alpha', '\\'), { label: 'main.ts', description: 'src' });
  });
});

describe('filterMessage', () => {
  it('names the filter while something matches', () => {
    assert.equal(filterMessage('todo', false), 'Showing bookmarks that match "todo"');
  });

  it('says nothing matches when the tree is empty', () => {
    assert.equal(filterMessage('todo', true), 'No bookmarks match "todo"');
  });
});

describe('clearQuestion', () => {
  it('uses the singular for one bookmark', () => {
    assert.equal(clearQuestion(1, 'main.ts'), 'Clear 1 bookmark in main.ts?');
  });

  it('uses the plural for several bookmarks', () => {
    assert.equal(clearQuestion(12, 'alpha'), 'Clear 12 bookmarks in alpha?');
  });

  it('takes any place name, like the open projects', () => {
    assert.equal(clearQuestion(3, 'the open projects'), 'Clear 3 bookmarks in the open projects?');
  });
});

describe('relocateSkippedText', () => {
  it('says one bookmark stayed where it was', () => {
    assert.equal(relocateSkippedText(1), '1 bookmark stayed where it was: its line already has one.');
  });

  it('says how many bookmarks stayed where they were', () => {
    assert.equal(relocateSkippedText(3), '3 bookmarks stayed where they were: their lines already have one.');
  });
});
