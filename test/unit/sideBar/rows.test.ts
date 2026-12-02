// Texts of side bar rows, the view message and the Clear question.
import * as assert from 'node:assert/strict';
import {
  bookmarkAriaLabel,
  bookmarkDescription,
  bookmarkRowLabel,
  bookmarkTooltip,
  clearQuestion,
  fileAriaLabel,
  fileRowText,
  filterMessage,
  groupRowText,
  positionText,
  relocateSkippedText,
  tildify,
} from '../../../src/core/sideBar/rows';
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
  it('says one bookmark was not moved', () => {
    assert.equal(relocateSkippedText(1), '1 bookmark was not moved: its line in the new file already has a bookmark.');
  });

  it('says how many bookmarks were not moved', () => {
    assert.equal(relocateSkippedText(3), '3 bookmarks were not moved: their lines in the new file already have bookmarks.');
  });
});

describe('groupRowText', () => {
  it('names the open projects group and says what it holds', () => {
    assert.deepEqual(groupRowText('open'), { label: 'Open projects', tooltip: 'Folders open in this window' });
  });

  it('names the other projects group and says what it holds', () => {
    assert.deepEqual(groupRowText('other'), { label: 'Other projects', tooltip: "Projects in the storage folder that aren't open in this window" });
  });
});

describe('tildify', () => {
  it('shows a path inside the home folder from ~', () => {
    assert.equal(tildify('/home/me/projects/alpha', '/home/me', '/'), '~/projects/alpha');
  });

  it('shows the home folder itself as ~', () => {
    assert.equal(tildify('/home/me', '/home/me', '/'), '~');
  });

  it('keeps a path outside the home folder', () => {
    assert.equal(tildify('/srv/alpha', '/home/me', '/'), '/srv/alpha');
  });

  it('keeps a sibling folder that starts with the home folder name', () => {
    assert.equal(tildify('/home/me2/alpha', '/home/me', '/'), '/home/me2/alpha');
  });

  it('keeps every path when there is no home folder to shorten', () => {
    assert.equal(tildify('/home/me/alpha', '', '/'), '/home/me/alpha');
  });
});

describe('bookmarkAriaLabel', () => {
  it('reads the row label, the 1-based position and the file name', () => {
    assert.equal(bookmarkAriaLabel(labeled, false), 'Parse config, line 12, column 5, main.ts');
  });

  it('says when the file is not found', () => {
    assert.equal(bookmarkAriaLabel(labeled, true), 'Parse config, line 12, column 5, main.ts, file not found');
  });
});

describe('fileAriaLabel', () => {
  it('reads the file name and its folder', () => {
    assert.equal(fileAriaLabel({ label: 'main.ts', description: 'src' }, false), 'main.ts, src');
  });

  it('reads only the file name at the project root', () => {
    assert.equal(fileAriaLabel({ label: 'README.md', description: '' }, false), 'README.md');
  });

  it('says when the file is not found', () => {
    assert.equal(fileAriaLabel({ label: 'main.ts', description: 'src' }, true), 'main.ts, src, file not found');
  });
});
