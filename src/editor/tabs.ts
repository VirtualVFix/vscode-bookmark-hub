// Tab handling shared by the editor commands and the side bar.
import { window, type TextDocument } from 'vscode';
import { textTabs } from './documents';

/** Turns a preview tab of `document` into a permanent one, as adding a bookmark is an intent to keep the file. */
export async function keepTabOpen(document: TextDocument): Promise<void> {
  // A group has one preview tab at most, so this shows the document once per group that previews it.
  for (const { tab, viewColumn, uri } of textTabs()) {
    if (tab.isPreview && uri.toString() === document.uri.toString()) {
      await window.showTextDocument(document, { viewColumn, preview: false, preserveFocus: true });
    }
  }
}
