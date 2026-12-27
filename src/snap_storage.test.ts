import { deepStrictEqual, ok } from "node:assert/strict";
import { lstat, mkdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { SnapStorage } from "./snap_storage.ts";
import { now } from "./snapshot.ts";

/** Helper to emulate Deno's `fetch("file://...")` support in Node's `fetch` option. */
async function fileFetch(input: string | URL | Request): Promise<Response> {
  const url = input instanceof Request ? input.url : input.toString();
  const data = await readFile(fileURLToPath(url));
  return new Response(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
}

describe("Snapshot storage", () => {
  const testDirectory = "test_data";
  let snaps: SnapStorage;

  before(async () => {
    await mkdir(testDirectory, { recursive: true });
    snaps = new SnapStorage(testDirectory);
  });

  after(async () => {
    snaps.close();
    await rm(testDirectory, { recursive: true, force: true });
  });

  it("opens a new database in the correct directory", async () => {
    const dbPath = join(testDirectory, "snaps.db");
    await lstat(dbPath);
  });

  it("does not retrieve a snapshot of an unknown URI", () => {
    ok(snaps.getLatestSnap("test:unknown") === undefined);
  });

  it("only retrieves an existing snapshot when it is not too old", async () => {
    const uri = "test:plaintext";
    await snaps.createSnap(uri, "test content");

    ok(snaps.getSnap(uri), "Snapshot could not be retrieved again at all");

    ok(
      snaps.getSnap(uri, { maxAge: 9999 }),
      "Snapshot could not be retrieved again despite large maxAge",
    );

    ok(
      snaps.getSnap(uri, { maxAge: -9999 }) === undefined,
      "Snapshot could be retrieved again despite negative maxAge",
    );
  });

  it("creates a JSON snapshot and retrieves it again", async () => {
    const uri = "test:json/simple";
    const data = { name: "John Doe", value: 42 };
    const createdSnap = await snaps.createSnap(uri, JSON.stringify(data));

    deepStrictEqual(
      snaps.getLatestSnap(uri),
      createdSnap,
      "Retrieved snapshot metadata does not match the created snapshot",
    );

    const loadedSnap = await snaps.loadJSON(uri);
    deepStrictEqual(
      loadedSnap.content,
      data,
      "JSON data could not be retrieved again",
    );
  });

  it("retrieves the latest snapshot if there are multiple", async () => {
    const uri = "test:updated";

    await snaps.createSnap(uri, JSON.stringify({ value: "old" }));
    await setTimeout(1000); // timestamp resolution is seconds
    await snaps.createSnap(uri, JSON.stringify({ value: "new" }));

    const snap = await snaps.loadJSON<{ value: string }>(uri);
    deepStrictEqual(
      snap.content,
      { value: "new" },
      "Snapshot should contain the latest content",
    );
  });

  it("retrieves a historical snapshot if there are multiple", async () => {
    const uri = "test:historical";

    await snaps.createSnap(uri, JSON.stringify({ value: "old" }));
    const oldTs = now();
    await setTimeout(1000); // timestamp resolution is seconds
    await snaps.createSnap(uri, JSON.stringify({ value: "new" }));

    const snap = await snaps.loadJSON<{ value: string }>(uri, {
      maxTimestamp: oldTs,
    });
    deepStrictEqual(
      snap.content,
      { value: "old" },
      "Snapshot should contain the historical content",
    );
  });

  it("caches a fetched JSON response", async () => {
    const url = pathToFileURL(resolve("package.json"));
    const fetchedSnap = await snaps.cache(url, { fetch: fileFetch });
    const storedSnap = await snaps.loadJSON(url.href);

    deepStrictEqual(
      await fetchedSnap.content.json(),
      storedSnap.content,
      "Fetched JSON response has not been persisted correctly",
    );

    ok(fetchedSnap.isFresh, "Fetched snapshots have to be marked as fresh");

    ok(!storedSnap.isFresh, "Existing snapshots should not be fresh");
  });

  it("caches a modified fetched JSON response", async () => {
    const url = pathToFileURL(resolve("README.md"));
    async function responseMutator(response: Response) {
      await response.text();

      return new Response(JSON.stringify({ mutation: true }), response);
    }
    const fetchedSnap = await snaps.cache(url, {
      fetch: fileFetch,
      responseMutator: responseMutator,
    });
    const fetchedJSON = (await fetchedSnap.content.json()) as {
    mutation?: boolean;
    };

    ok(fetchedJSON.mutation, "JSON response was not mutated");
  });
});
