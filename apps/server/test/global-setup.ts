import fs from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import type { TestProject } from 'vitest/node';

let replSet: MongoMemoryReplSet | undefined;

/** Locally installed mongod (avoids a download); override with MONGOMS_SYSTEM_BINARY. */
function systemBinary(): string | undefined {
  if (process.env.MONGOMS_SYSTEM_BINARY) return process.env.MONGOMS_SYSTEM_BINARY;
  const candidates = [
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
    '/usr/bin/mongod',
    '/usr/local/bin/mongod',
    '/opt/homebrew/bin/mongod',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

export async function setup(project: TestProject) {
  const binary = systemBinary();
  // Transactions need a replica set: a single-node set is enough.
  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    binary: binary ? { systemBinary: binary } : undefined,
  });
  await replSet.waitUntilRunning();
  project.provide('mongoUri', replSet.getUri());
}

export async function teardown() {
  await replSet?.stop();
}

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}
