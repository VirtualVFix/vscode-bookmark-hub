// Errors storage throws when it refuses to touch a file, so callers can tell them from a failed write.

/** A write, rename, copy, delete or folder creation stopped because its real path is outside the write boundary. */
export class BoundaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BoundaryError';
  }
}

/** The recovery copy of an unreadable storage file failed, so the original is left alone and the save didn't happen. */
export class BackupFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupFailedError';
  }
}

/** A save found the file written by a newer version of the extension, so it is left alone and the edit stays pending. */
export class NewerVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NewerVersionError';
  }
}
