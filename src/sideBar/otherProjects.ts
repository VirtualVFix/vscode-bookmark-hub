// The "Other projects" group: whether it shows, and the projects under it once it was expanded.
import type { BookmarkStore } from '../contracts';
import type { OtherProjectsInput } from '../core/sideBar/tree';
import type { ProjectBookmarks } from '../model';

/** What the side bar knows about other projects between refreshes. */
export class OtherProjects {
  /** Whether the store has other projects, as last asked. */
  private exists = false;
  /** Set once the group was expanded; from then on every refresh reads the projects again. */
  private loaded = false;
  private loading: Promise<void> | undefined;
  /** A store change without paths may add or remove other projects, so the next refresh asks again. */
  private stale = false;
  private current: readonly ProjectBookmarks[] = [];

  constructor(private readonly store: BookmarkStore) {}

  /** The other projects as last read: empty until the group was expanded. */
  get projects(): readonly ProjectBookmarks[] {
    return this.current;
  }

  /** Makes the next refresh ask the store again whether other projects exist. */
  markStale(): void {
    this.stale = true;
  }

  /**
   * Brings the group up to date for a refresh and returns the tree's `other` input, or undefined when the group is
   * hidden. `enabled` is the setting and storage mode; `full` refreshes always ask whether other projects exist.
   */
  async refresh(enabled: boolean, full: boolean): Promise<OtherProjectsInput | undefined> {
    if (enabled && (full || this.stale)) {
      this.exists = await this.store.hasOtherProjects();
    }
    this.stale = false;
    if (!enabled || !this.exists) {
      this.exists = false;
      this.loaded = false;
      this.loading = undefined;
      this.current = [];
      return undefined;
    }
    if (this.loaded) {
      this.current = await this.store.loadOtherProjects();
    }
    return { loaded: this.loaded, projects: this.current };
  }

  /** The first call marks the group loaded and starts `rebuild`; later calls wait for that same rebuild. */
  load(rebuild: () => Promise<void>): Promise<void> {
    if (!this.loaded) {
      this.loaded = true;
      this.loading = rebuild();
    }
    return this.loading ?? Promise.resolve();
  }
}
