#!/usr/bin/env node
/**
 * Starts (or stops) a single-node MongoDB replica set for local development.
 * Transactions — which the booking engine relies on — require a replica set, so a
 * plain standalone mongod is not enough. Data lives in ./.data/mongo.
 *
 *   node scripts/dev-mongo.mjs             start on 127.0.0.1:27018 (idempotent)
 *   node scripts/dev-mongo.mjs --if-local  same, but only when MONGODB_URI (env or apps/server/.env)
 *                                          points at this local replica set (used by `npm run dev`)
 *   node scripts/dev-mongo.mjs --stop      shut it down
 *
 * Env: MONGOD_PATH (path to mongod), DEV_MONGO_PORT (default 27018)
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'apps/server/package.json'));
// The driver is reached through Mongoose (a direct dependency of the server package).
const { MongoClient } = require('mongoose').mongo;

const port = Number(process.env.DEV_MONGO_PORT ?? 27018);
const dbPath = path.join(root, '.data', 'mongo');
const logPath = path.join(root, '.data', 'mongo.log');
const uri = `mongodb://127.0.0.1:${port}/?directConnection=true`;

function findMongod() {
  if (process.env.MONGOD_PATH) return process.env.MONGOD_PATH;
  const candidates =
    process.platform === 'win32'
      ? ['8.0', '7.0', '6.0'].map((v) => `C:\\Program Files\\MongoDB\\Server\\${v}\\bin\\mongod.exe`)
      : ['/usr/bin/mongod', '/usr/local/bin/mongod', '/opt/homebrew/bin/mongod'];
  return candidates.find((p) => fs.existsSync(p)) ?? 'mongod';
}

function portOpen() {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => (socket.destroy(), resolve(true)));
    socket.once('error', () => resolve(false));
  });
}

async function waitForPort(timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await portOpen()) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

async function initiate() {
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 });
  await client.connect();
  const admin = client.db('admin');
  try {
    await admin.command({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: `127.0.0.1:${port}` }] } });
    console.log('replica set rs0 initiated');
  } catch (err) {
    if (!/already initialized/i.test(err.message)) throw err;
  }
  for (let i = 0; i < 40; i++) {
    const hello = await admin.command({ hello: 1 });
    if (hello.isWritablePrimary) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await client.close();
}

async function stop() {
  if (!(await portOpen())) return console.log('not running');
  const client = new MongoClient(uri);
  await client.connect();
  await client.db('admin').command({ shutdown: 1 }).catch(() => undefined);
  await client.close().catch(() => undefined);
  console.log('stopped');
}

async function start() {
  if (await portOpen()) {
    await initiate();
    console.log(`already running → MONGODB_URI=mongodb://127.0.0.1:${port}/hms?replicaSet=rs0`);
    return;
  }
  fs.mkdirSync(dbPath, { recursive: true });
  const out = fs.openSync(logPath, 'a');
  const child = spawn(findMongod(), ['--replSet', 'rs0', '--port', String(port), '--bind_ip', '127.0.0.1', '--dbpath', dbPath], {
    detached: true,
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  child.on('error', (err) => {
    console.error(`could not start mongod (${err.message}). Set MONGOD_PATH to your mongod binary.`);
    process.exit(1);
  });
  child.unref();
  if (!(await waitForPort())) {
    console.error(`mongod did not start; see ${logPath}`);
    process.exit(1);
  }
  await initiate();
  console.log(`MongoDB replica set ready → MONGODB_URI=mongodb://127.0.0.1:${port}/hms?replicaSet=rs0 (logs: ${path.relative(root, logPath)})`);
}

/** MONGODB_URI as the API will see it: the environment first, then apps/server/.env. */
function configuredUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envFile = path.join(root, 'apps/server/.env');
  if (!fs.existsSync(envFile)) return undefined;
  const line = fs
    .readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .find((l) => /^\s*MONGODB_URI\s*=/.test(l));
  return line?.split('=').slice(1).join('=').trim().replace(/^["']|["']$/g, '') || undefined;
}

function pointsAtLocalReplicaSet(value) {
  if (!value) return true; // no configuration yet: assume the documented local default
  const hosts = value.replace(/^mongodb(\+srv)?:\/\/([^@/]*@)?/, '').split(/[/?]/)[0];
  return hosts.split(',').some((h) => new RegExp(`^(127\\.0\\.0\\.1|localhost):${port}$`).test(h.trim()));
}

async function startIfLocal() {
  const value = configuredUri();
  if (!pointsAtLocalReplicaSet(value)) {
    console.log(`MONGODB_URI points at another server; not starting the local replica set.`);
    return;
  }
  await start();
}

const main = process.argv.includes('--stop') ? stop : process.argv.includes('--if-local') ? startIfLocal : start;
main().catch((err) => {
  console.error(err);
  process.exit(1);
});
