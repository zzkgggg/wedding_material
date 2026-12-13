#!/usr/bin/env node
import { ensureLocalStorageEnvironment } from './ensure-local-storage-env.mjs';

import { spawnSync } from 'node:child_process';
import { readFile, statfs } from 'node:fs/promises';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envPath = resolve(root, '.env');
const baseComposeFile = 'deploy/docker-compose.yml';
const lanComposeFile = 'deploy/docker-compose.lan.yml';
const cloudflareComposeFile = 'deploy/docker-compose.cloudflare.yml';
const gatewayPort = 8180;

export function parseEnv(contents) {
  const values = new Map();

  for (const rawLine of contents.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;

    const separator = line.indexOf('=');
    if (separator < 1) continue;

    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    values.set(key, value);
  }

  return values;
}

export function isPrivateIpv4(address) {
  if (isIP(address) !== 4) return false;
  const [first, second] = address.split('.').map(Number);
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

export function validateCloudflareConfig(env) {
  const originRaw = (env.get('SEKEREAGLE_PUBLIC_ORIGIN') ?? '').trim();
  const token = (env.get('CLOUDFLARE_TUNNEL_TOKEN') ?? '').trim();
  if (!token) {
    throw new Error('CLOUDFLARE_TUNNEL_TOKEN is required in .env for Cloudflare Tunnel deployment');
  }
  let origin;
  try {
    origin = new URL(originRaw);
  } catch {
    throw new Error(
      'SEKEREAGLE_PUBLIC_ORIGIN must be a bare https:// origin (e.g. https://gallery.example.com)',
    );
  }
  if (
    origin.protocol !== 'https:' ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  ) {
    throw new Error('SEKEREAGLE_PUBLIC_ORIGIN must be a bare https:// origin without path/query');
  }
  const configuredHost = (env.get('SEKEREAGLE_PUBLIC_HOST') ?? '').trim();
  if (configuredHost && configuredHost !== origin.host) {
    throw new Error(
      `SEKEREAGLE_PUBLIC_HOST (${configuredHost}) does not match SEKEREAGLE_PUBLIC_ORIGIN host (${origin.host})`,
    );
  }
  return { origin: origin.origin, host: origin.host };
}

export function selectComposeFiles({ lanAddress = '', cloudflare = false } = {}) {
  const files = [baseComposeFile];
  if (lanAddress) files.push(lanComposeFile);
  if (cloudflare) files.push(cloudflareComposeFile);
  return files;
}

export function composeArgs(composeFiles, commandArgs) {
  return [
    'compose',
    '--env-file',
    '.env',
    ...composeFiles.flatMap((file) => ['-f', file]),
    ...commandArgs,
  ];
}

export function expectedGatewayBindings(lanAddress) {
  return [
    { HostIp: '127.0.0.1', HostPort: String(gatewayPort) },
    ...(lanAddress ? [{ HostIp: lanAddress, HostPort: String(gatewayPort) }] : []),
  ];
}

export function assertBuildSpace(availableBytes) {
  if (!Number.isFinite(availableBytes) || availableBytes < 24 * 1024 ** 3) {
    throw new Error(
      'Deployment requires at least 24 GiB of free host disk space before building; free space and retry',
    );
  }
}

export function assertGatewayBindings(portBindings, lanAddress) {
  const actualBindings = portBindings['8080/tcp'] ?? [];
  for (const expected of expectedGatewayBindings(lanAddress)) {
    if (
      !actualBindings.some(
        (actual) => actual.HostIp === expected.HostIp && actual.HostPort === expected.HostPort,
      )
    ) {
      throw new Error(
        `Gateway binding verification failed: expected ${expected.HostIp}:${expected.HostPort}`,
      );
    }
  }
}

export function healthWaitAttempts(
  interval = process.env.SEKEREAGLE_HEALTHCHECK_INTERVAL ?? '60s',
  pollMs = 2_000,
) {
  const match = /^(\d+)s$/u.exec(String(interval).trim());
  const seconds = match ? Number(match[1]) : 60;
  const budgetMs = Math.max(60_000, seconds * 3_000 + 30_000);
  return Math.max(30, Math.ceil(budgetMs / pollMs));
}

function localIpv4Addresses() {
  return new Set(
    Object.values(networkInterfaces())
      .flatMap((entries) => entries ?? [])
      .filter((entry) => entry.family === 'IPv4')
      .map((entry) => entry.address),
  );
}

function runDocker(args, options = {}) {
  const result = spawnSync('docker', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: options.env ? { ...process.env, ...options.env } : process.env,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = options.capture ? (result.stderr || result.stdout || '').trim() : '';
    throw new Error(
      detail
        ? `docker ${args[0]} failed: ${detail}`
        : `docker ${args[0]} failed (${result.status})`,
    );
  }
  return result.stdout ?? '';
}

async function waitForServiceHealth(
  composeFiles,
  service,
  extraEnv,
  attempts = healthWaitAttempts(),
) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const containerId = runDocker(composeArgs(composeFiles, ['ps', '-q', service]), {
      capture: true,
      env: extraEnv,
    }).trim();
    if (containerId) {
      const status = runDocker(
        [
          'inspect',
          '--format',
          '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}',
          containerId,
        ],
        { capture: true },
      ).trim();
      if (status === 'healthy' || status === 'running') {
        if (status === 'healthy') return containerId;
      }
      if (status === 'unhealthy' || status === 'exited' || status === 'dead') {
        throw new Error(`Service ${service} entered ${status} state`);
      }
    }
    await delay(2_000);
  }
  throw new Error(`Timed out waiting for ${service} to become healthy`);
}

async function waitForHttpHealth(url, attempts = 30) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(3_000) });
      if (response.ok) return;
    } catch {
      // Gateway may still be finishing its initial bind.
    }
    await delay(1_000);
  }
  throw new Error(`Health check failed for ${url}`);
}

async function main() {
  const preflightOnly = process.argv.includes('--preflight');
  const cloudflare = process.argv.includes('--cloudflare');
  if (!preflightOnly) await ensureLocalStorageEnvironment(envPath);
  const env = parseEnv(await readFile(envPath, 'utf8'));
  const lanAddress = (env.get('SEKEREAGLE_GATEWAY_LAN_ADDRESS') ?? '').trim();

  if (lanAddress) {
    if (!isPrivateIpv4(lanAddress)) {
      throw new Error(
        `SEKEREAGLE_GATEWAY_LAN_ADDRESS must be a private RFC1918 IPv4 address; got "${lanAddress}"`,
      );
    }
    const localAddresses = localIpv4Addresses();
    if (!localAddresses.has(lanAddress)) {
      throw new Error(
        `SEKEREAGLE_GATEWAY_LAN_ADDRESS (${lanAddress}) is not assigned to this host`,
      );
    }
  }

  let extraEnv = {};
  let cloudflareConfig = null;
  if (cloudflare) {
    cloudflareConfig = validateCloudflareConfig(env);
    extraEnv = { SEKEREAGLE_PUBLIC_HOST: cloudflareConfig.host };
  }

  const composeFiles = selectComposeFiles({ lanAddress, cloudflare });
  const modeLabel = [
    lanAddress ? `local + LAN (${lanAddress})` : 'local only',
    cloudflare ? `Cloudflare Tunnel (${cloudflareConfig.origin})` : null,
  ]
    .filter(Boolean)
    .join(' + ');

  process.stdout.write(`Deployment mode: ${modeLabel}\n`);
  process.stdout.write(`Compose files: ${composeFiles.join(', ')}\n`);

  const stats = await statfs(root);
  assertBuildSpace(Number(stats.bavail) * Number(stats.bsize));

  runDocker(composeArgs(composeFiles, ['config', '--quiet']), { env: extraEnv });
  if (preflightOnly) {
    process.stdout.write('Preflight check passed.\n');
    return;
  }

  runDocker(
    composeArgs(composeFiles, [
      'build',
      'migrate',
      'api',
      'operations',
      'share-renderer',
      'worker',
      'web',
    ]),
    {
      env: extraEnv,
    },
  );
  runDocker(composeArgs(composeFiles, ['up', '-d', 'postgres', 'minio', 'minio-init']), {
    env: extraEnv,
  });
  await waitForServiceHealth(composeFiles, 'postgres', extraEnv);
  await waitForServiceHealth(composeFiles, 'minio', extraEnv);

  // Stop writers during database migrations so no stale code reads an upgraded schema.
  runDocker(
    composeArgs(composeFiles, ['stop', 'gateway', 'api', 'operations', 'share-renderer', 'worker']),
    {
      env: extraEnv,
    },
  );
  runDocker(composeArgs(composeFiles, ['run', '--rm', 'migrate']), { env: extraEnv });

  const runtimeServices = ['api', 'operations', 'share-renderer', 'worker', 'web', 'gateway'];
  if (cloudflare) runtimeServices.push('cloudflared');
  runDocker(composeArgs(composeFiles, ['up', '-d', ...runtimeServices]), { env: extraEnv });

  await waitForServiceHealth(composeFiles, 'api', extraEnv);
  await waitForServiceHealth(composeFiles, 'operations', extraEnv);
  await waitForServiceHealth(composeFiles, 'share-renderer', extraEnv);
  await waitForServiceHealth(composeFiles, 'worker', extraEnv);
  await waitForServiceHealth(composeFiles, 'web', extraEnv);

  const gatewayId = runDocker(composeArgs(composeFiles, ['ps', '-q', 'gateway']), {
    capture: true,
    env: extraEnv,
  }).trim();
  const bindings = JSON.parse(
    runDocker(['inspect', '--format', '{{json .NetworkSettings.Ports}}', gatewayId], {
      capture: true,
    }),
  );
  assertGatewayBindings(bindings, lanAddress);

  const healthUrls = [`http://127.0.0.1:${gatewayPort}/api/health/ready`];
  if (lanAddress) healthUrls.push(`http://${lanAddress}:${gatewayPort}/api/health/ready`);
  for (const url of healthUrls) await waitForHttpHealth(url);

  process.stdout.write(`Deployment verified (${healthUrls.join(', ')})\n`);
  if (cloudflareConfig) {
    process.stdout.write(
      `Cloudflare Tunnel active; verify your public hostname (${cloudflareConfig.origin}) points to http://gateway:8080.\n`,
    );
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
