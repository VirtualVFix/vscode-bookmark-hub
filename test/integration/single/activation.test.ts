// The extension starts in a window with one folder.
import * as assert from 'node:assert/strict';
import { extensions } from 'vscode';
import { EXTENSION_ID } from '../../../src/constants';
import type { BookmarkHubApi } from '../../../src/contracts';

describe('activation in a single folder', () => {
  it('has the folder as the only open project', async () => {
    const extension = extensions.getExtension<BookmarkHubApi>(EXTENSION_ID);
    assert.ok(extension, 'extension not found');
    const api = await extension.activate();
    await api.store.ready;
    assert.deepEqual(
      api.store.openProjects().map((project) => project.name),
      ['alpha'],
    );
  });
});
