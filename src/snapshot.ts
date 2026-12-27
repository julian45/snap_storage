// import { crypto, encodeHex, joinPath } from "./deps.ts";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Writable } from "node:stream";

export type Content =
  | Uint8Array<ArrayBuffer>
  | ReadableStream<Uint8Array<ArrayBuffer>>;

/** Policy which is used to filter snapshots. */
export interface Policy {
  /**
   * Maximum age of the snapshot in seconds.
   * Age is relative to {@linkcode maxTimestamp} (if given) or the current time.
   */
  maxAge?: number;
  /** Maximum creation date and time in seconds since the UNIX epoch. */
  maxTimestamp?: number;
}

/** Metadata of a snapshot for an URI. */
export interface SnapMeta {
  /** Creation date and time in seconds since the UNIX epoch. */
  timestamp: number;
  /** Hash of the content. Used to determine the path. */
  contentHash: string;
  /** Path to the content. */
  path: string;
}

/** Metadata and content of a snapshot for an URI. */
export interface Snapshot<T> extends SnapMeta {
  content: T;
  /** Indicates that the snapshot has been created by the returning method. */
  isFresh?: boolean;
}

/** Options for creating snapshots. */
export interface WriteOptions {
  /**
   * Hash of a previous snapshot's content. Used to prevent unnecessary
   * overwriting of a snapshot file with the same content.
   */
  previousHash?: string;
}

/** Validates whether the given snapshot follows the given policy. */
export function followsPolicy(snap: SnapMeta, policy: Policy) {
  if (policy.maxAge) {
    return (policy.maxTimestamp ?? now()) < snap.timestamp + policy.maxAge;
  }
  return true;
}

/** Calculates a hash over the given content. */
export async function hash(content: Content): Promise<string> {
  //const contentHash = await crypto.subtle.digest("SHA-256", content);
  const contentHash = createHash("sha256");
  if (content instanceof ReadableStream) {
    for await (const part of content) contentHash.update(part);
  } else {
    contentHash.update(content);
  }
  return contentHash.digest("hex");
}

export const hashLength = 64;

/** Determines the path to a snapshot based on the hash of its content. */
export function snapPath(basePath: string, contentHash: string): string {
  assert(contentHash.length === hashLength);
  const dirNameLength = 2;

  return join(
    basePath,
    "snaps",
    contentHash.slice(0, dirNameLength),
    contentHash.slice(dirNameLength),
  );
}

/** Writes a new snapshot with the given content and returns its metadata. */
export async function writeSnap(
  basePath: string,
  content: Content | string,
  options: WriteOptions = {},
): Promise<SnapMeta> {
  if (typeof content === "string") {
    textEncoder ??= new TextEncoder();
    content = textEncoder.encode(content);
  }

  // Readable streams can only be consumed once, so we need a copy for hashing.
  let contentForHashing = content;
  if (content instanceof ReadableStream) {
    [content, contentForHashing] = content.tee();
  }

  const timestamp = now();
  const contentHash = await hash(contentForHashing);
  const path = snapPath(basePath, contentHash);

  // Check if there is already a snapshot file with the same content.
  if (contentHash === options.previousHash) {
    if (content instanceof ReadableStream) {
      await content.cancel();
    }
  } else {
    await mkdir(dirname(path), { recursive: true });

    if (content instanceof ReadableStream) {
      await content.pipeTo(Writable.toWeb(createWriteStream(path)));
      // snapFile closes automatically when the end of the stream has been reached
    } else {
      await writeFile(path, content);
    }
  }

  return {
    timestamp,
    contentHash,
    path,
  };
}

let textEncoder: TextEncoder;

/**
 * Returns the current timestamp in seconds since the UNIX epoch.
 */
export function now() {
  return Math.floor(Date.now() / 1000);
}
