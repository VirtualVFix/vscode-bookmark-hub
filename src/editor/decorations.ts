// Draws bookmarks in the visible editors: a gutter icon and ruler mark per color, a whole-line type and labels.
import {
  OverviewRulerLane,
  Range,
  ThemeColor,
  window,
  workspace,
  type DecorationOptions,
  type Disposable,
  type TextEditor,
  type TextEditorDecorationType,
} from 'vscode';
import { THEME_COLORS } from '../constants';
import type { BookmarkStore } from '../contracts';
import { NAMED_COLOR_THEME_IDS } from '../core/icons';
import { BOOKMARK_COLORS, type Bookmark, type BookmarkColor, type OverviewRulerLaneSetting, type Settings } from '../model';
import { affectsSettings, readSettings } from '../shared/settings';
import { isBookmarkable, pathOf } from './documents';
import { bookmarkIconUri } from './icons';
import type { DecorationSnapshot } from './testHooks';

/** The decoration types of one generation: one per color, plus the whole-line and the label type. */
interface DecorationTypes {
  readonly byColor: Readonly<Record<BookmarkColor, TextEditorDecorationType>>;
  readonly line: TextEditorDecorationType;
  readonly label: TextEditorDecorationType;
}

/** VS Code's lane for each `overviewRulerLane` setting. */
const LANES: Readonly<Record<Exclude<OverviewRulerLaneSetting, 'none'>, OverviewRulerLane>> = {
  left: OverviewRulerLane.Left,
  center: OverviewRulerLane.Center,
  right: OverviewRulerLane.Right,
  full: OverviewRulerLane.Full,
};

/** The gutter icon and ruler mark of one color. */
function colorType(color: BookmarkColor, settings: Settings): TextEditorDecorationType {
  const rulerColor = new ThemeColor(color === 'default' ? THEME_COLORS.overviewRuler : NAMED_COLOR_THEME_IDS[color]);
  const ruler =
    settings.overviewRulerLane === 'none' ? {} : { overviewRulerColor: rulerColor, overviewRulerLane: LANES[settings.overviewRulerLane] };
  return window.createTextEditorDecorationType({
    gutterIconPath: bookmarkIconUri(color, 'dark', settings),
    gutterIconSize: 'contain',
    light: { gutterIconPath: bookmarkIconUri(color, 'light', settings) },
    dark: { gutterIconPath: bookmarkIconUri(color, 'dark', settings) },
    ...ruler,
  });
}

/** A fresh generation of decoration types for `settings`. */
function createTypes(settings: Settings): DecorationTypes {
  const byColor = {} as Record<BookmarkColor, TextEditorDecorationType>;
  for (const color of BOOKMARK_COLORS) {
    byColor[color] = colorType(color, settings);
  }
  return {
    byColor,
    line: window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: new ThemeColor(THEME_COLORS.lineBackground),
      border: '1px solid',
      borderColor: new ThemeColor(THEME_COLORS.lineBorder),
    }),
    label: window.createTextEditorDecorationType({
      after: { color: new ThemeColor(THEME_COLORS.labelForeground), margin: '0 0 0 2ch' },
    }),
  };
}

function disposeTypes(types: DecorationTypes): void {
  for (const type of Object.values(types.byColor)) {
    type.dispose();
  }
  types.line.dispose();
  types.label.dispose();
}

/** Draws bookmarks in every visible editor and keeps them current. */
export class Decorations implements Disposable {
  private types: DecorationTypes;
  private generation = 0;
  private timer: NodeJS.Timeout | undefined;
  private readonly snapshots = new Map<TextEditor, DecorationSnapshot>();
  /** What each editor was last given, so unchanged editors cost no calls. */
  private readonly signatures = new Map<TextEditor, string>();
  private readonly subscriptions: Disposable[];

  constructor(private readonly store: BookmarkStore) {
    this.types = createTypes(readSettings());
    this.subscriptions = [
      window.onDidChangeVisibleTextEditors(() => this.requestDraw()),
      window.onDidChangeTextEditorViewColumn(() => this.requestDraw()),
      store.onDidChange(() => this.requestDraw()),
      // VS Code moves decorations along with edits itself, but the engine may decide otherwise, so draw afresh.
      workspace.onDidChangeTextDocument((event) => {
        if (event.contentChanges.length > 0) {
          this.forget(pathOf(event.document));
          this.requestDraw();
        }
      }),
      workspace.onDidChangeConfiguration((event) => {
        if (affectsSettings(event, 'gutterIconFillColor', 'gutterIconBorderColor', 'overviewRulerLane', 'editorShowLabels')) {
          this.recreateTypes();
        }
      }),
    ];
    this.drawAll();
  }

  /** The last drawn state of every visible editor. */
  snapshotsOfVisibleEditors(): readonly DecorationSnapshot[] {
    return window.visibleTextEditors.flatMap((editor) => {
      const snapshot = this.snapshots.get(editor);
      return snapshot ? [snapshot] : [];
    });
  }

  /** Draws all visible editors soon; calls made in the same tick share one draw. */
  requestDraw(): void {
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      this.drawAll();
    }, 0);
  }

  dispose(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.subscriptions.forEach((subscription) => subscription.dispose());
    disposeTypes(this.types);
    this.snapshots.clear();
    this.signatures.clear();
  }

  private forget(path: string): void {
    for (const editor of this.signatures.keys()) {
      if (pathOf(editor.document) === path) {
        this.signatures.delete(editor);
      }
    }
  }

  private recreateTypes(): void {
    const old = this.types;
    this.types = createTypes(readSettings());
    this.generation += 1;
    this.signatures.clear();
    this.drawAll();
    disposeTypes(old);
  }

  private drawAll(): void {
    const visible = new Set(window.visibleTextEditors);
    for (const editor of [...this.snapshots.keys()]) {
      if (!visible.has(editor)) {
        this.snapshots.delete(editor);
        this.signatures.delete(editor);
      }
    }
    const settings = readSettings();
    for (const editor of visible) {
      this.draw(editor, settings);
    }
  }

  private draw(editor: TextEditor, settings: Settings): void {
    const { document } = editor;
    const path = pathOf(document);
    const { byColor, lineBackground, labels } = layout(isBookmarkable(document) ? this.store.bookmarksIn(path) : [], document.lineCount, settings.editorShowLabels);
    this.snapshots.set(editor, { path, viewColumn: editor.viewColumn, byColor, lineBackground, labels, generation: this.generation });

    const signature = JSON.stringify([byColor, labels]);
    if (this.signatures.get(editor) === signature) {
      return;
    }
    this.signatures.set(editor, signature);
    for (const color of BOOKMARK_COLORS) {
      editor.setDecorations(this.types.byColor[color], (byColor[color] ?? []).map(startOfLine));
    }
    editor.setDecorations(this.types.line, lineBackground.map(startOfLine));
    editor.setDecorations(
      this.types.label,
      labels.map((label): DecorationOptions => {
        const end = document.lineAt(label.line).range.end;
        return { range: new Range(end, end), renderOptions: { after: { contentText: label.text } } };
      }),
    );
  }
}

/** What one editor shows, sorted by line. The first bookmark on a line wins; lines past the end are skipped. */
function layout(
  bookmarks: readonly Bookmark[],
  lineCount: number,
  showLabels: boolean,
): { byColor: Partial<Record<BookmarkColor, number[]>>; lineBackground: number[]; labels: { line: number; text: string }[] } {
  const byColor: Partial<Record<BookmarkColor, number[]>> = {};
  const labels: { line: number; text: string }[] = [];
  const lineSet = new Set<number>();
  for (const bookmark of bookmarks) {
    if (bookmark.line >= lineCount || lineSet.has(bookmark.line)) {
      continue;
    }
    lineSet.add(bookmark.line);
    (byColor[bookmark.color] ??= []).push(bookmark.line);
    if (showLabels && bookmark.label) {
      labels.push({ line: bookmark.line, text: bookmark.label });
    }
  }
  for (const lines of Object.values(byColor)) {
    lines.sort((a, b) => a - b);
  }
  labels.sort((a, b) => a.line - b.line);
  return { byColor, lineBackground: [...lineSet].sort((a, b) => a - b), labels };
}

/** An empty range at the start of `line`, where line decorations anchor. */
function startOfLine(line: number): Range {
  return new Range(line, 0, line, 0);
}
