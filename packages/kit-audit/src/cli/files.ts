/** The few file operations `guide` and `init` need, injectable for tests. */
import { lstat, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";

export type CliFileSystem = {
  /** Text of the file; rejects when it does not exist. */
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, text: string) => Promise<void>;
  /** Creates the folder and its parents. */
  mkdir: (path: string) => Promise<void>;
  /** Names in the folder; rejects when it does not exist. */
  readdir: (path: string) => Promise<string[]>;
  /** Moves the file over the target in one step; used to replace a file without a half-written state. */
  rename?: (from: string, to: string) => Promise<void>;
  /** Whether the path is a symbolic link (not followed); `false` when it does not exist. */
  isSymlink?: (path: string) => Promise<boolean>;
};

export const nodeCliFileSystem: CliFileSystem = {
  readFile: (path) => readFile(path, "utf8"),
  writeFile: (path, text) => writeFile(path, text),
  mkdir: async (path) => {
    await mkdir(path, { recursive: true });
  },
  readdir: (path) => readdir(path),
  rename: (from, to) => rename(from, to),
  isSymlink: async (path) => {
    try {
      return (await lstat(path)).isSymbolicLink();
    } catch {
      return false;
    }
  },
};

/** The text of a file, or `undefined` when it cannot be read. */
export async function readIfExists(fs: CliFileSystem, path: string): Promise<string | undefined> {
  try {
    return await fs.readFile(path);
  } catch {
    return undefined;
  }
}

/** Whether a read error only means "there is no such file". */
function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "ENOENT" || code === "ENOTDIR") return true;
  return error instanceof Error && /^ENOENT\b/.test(error.message);
}

/** The text of a file, `undefined` when it does not exist; any other failure (permission, I/O) is thrown. */
export async function readExisting(fs: CliFileSystem, path: string): Promise<string | undefined> {
  try {
    return await fs.readFile(path);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}
