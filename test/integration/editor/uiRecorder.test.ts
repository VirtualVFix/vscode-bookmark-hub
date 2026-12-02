// The editor UI keeps shown messages and quick picks only for the test hooks, never in a normal run.
import * as assert from 'node:assert/strict';
import { ExtensionMode } from 'vscode';
import { createEditorUi, recorderFor } from '../../../src/editor/ui';

describe('editor UI recorder', () => {
  it('records nothing outside test mode, so shown messages never pile up in a normal window', () => {
    assert.equal(recorderFor(ExtensionMode.Production), undefined);
    assert.equal(recorderFor(ExtensionMode.Development), undefined);
  });

  it('records shown messages in test mode for the test hooks', () => {
    const recorder = recorderFor(ExtensionMode.Test);
    assert.ok(recorder, 'test mode has a recorder');
    createEditorUi(recorder).status('recorded', 1);
    assert.deepEqual(recorder.messages, [{ kind: 'status', text: 'recorded' }]);
  });

  it('shows messages without a recorder', () => {
    assert.doesNotThrow(() => createEditorUi(undefined).status('not recorded', 1));
  });
});
