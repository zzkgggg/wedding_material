import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  assertBuildSpace,
  assertGatewayBindings,
  composeArgs,
  expectedGatewayBindings,
  healthWaitAttempts,
  isPrivateIpv4,
  parseEnv,
  selectComposeFiles,
  validateCloudflareConfig,
} from './deploy.mjs';

test('parseEnv ignores comments and strips matching quotes', () => {
  const env = parseEnv(`
# comment
POSTGRES_USER=sekereagle
SEKEREAGLE_GATEWAY_LAN_ADDRESS="192.168.1.10"
SEKEREAGLE_PUBLIC_ORIGIN='https://gallery.example.com'
`);
  assert.equal(env.get('POSTGRES_USER'), 'sekereagle');
  assert.equal(env.get('SEKEREAGLE_GATEWAY_LAN_ADDRESS'), '192.168.1.10');
  assert.equal(env.get('SEKEREAGLE_PUBLIC_ORIGIN'), 'https://gallery.example.com');
});

test('selectComposeFiles adds LAN and Cloudflare overlays only when enabled', () => {
  assert.deepEqual(selectComposeFiles(), ['deploy/docker-compose.yml']);
  assert.deepEqual(selectComposeFiles({ lanAddress: '192.168.1.10' }), [
    'deploy/docker-compose.yml',
    'deploy/docker-compose.lan.yml',
  ]);
  assert.deepEqual(selectComposeFiles({ cloudflare: true }), [
    'deploy/docker-compose.yml',
    'deploy/docker-compose.cloudflare.yml',
  ]);
  assert.deepEqual(selectComposeFiles({ lanAddress: '192.168.1.10', cloudflare: true }), [
    'deploy/docker-compose.yml',
    'deploy/docker-compose.lan.yml',
    'deploy/docker-compose.cloudflare.yml',
  ]);
});

test('isPrivateIpv4 accepts RFC1918 addresses and rejects wildcard/public hosts', () => {
  for (const address of ['10.0.0.1', '172.16.0.1', '172.31.255.254', '192.168.1.10']) {
    assert.equal(isPrivateIpv4(address), true);
  }
  for (const address of ['0.0.0.0', '127.0.0.1', '8.8.8.8', '172.32.0.1', 'example.com']) {
    assert.equal(isPrivateIpv4(address), false);
  }
});

test('validateCloudflareConfig enforces token, bare HTTPS origin, and matching host', () => {
  assert.deepEqual(
    validateCloudflareConfig(
      new Map([
        ['CLOUDFLARE_TUNNEL_TOKEN', 'secret-token'],
        ['SEKEREAGLE_PUBLIC_ORIGIN', 'https://gallery.example.com'],
      ]),
    ),
    { origin: 'https://gallery.example.com', host: 'gallery.example.com' },
  );
  assert.throws(
    () =>
      validateCloudflareConfig(
        new Map([['SEKEREAGLE_PUBLIC_ORIGIN', 'https://gallery.example.com']]),
      ),
    /CLOUDFLARE_TUNNEL_TOKEN/,
  );
  assert.throws(
    () =>
      validateCloudflareConfig(
        new Map([
          ['CLOUDFLARE_TUNNEL_TOKEN', 'secret-token'],
          ['SEKEREAGLE_PUBLIC_ORIGIN', 'http://gallery.example.com'],
        ]),
      ),
    /https:\/\//,
  );
  assert.throws(
    () =>
      validateCloudflareConfig(
        new Map([
          ['CLOUDFLARE_TUNNEL_TOKEN', 'secret-token'],
          ['SEKEREAGLE_PUBLIC_ORIGIN', 'https://gallery.example.com'],
          ['SEKEREAGLE_PUBLIC_HOST', 'other.example.com'],
        ]),
      ),
    /does not match/,
  );
});

test('composeArgs formats env-file and compose overlays in order', () => {
  assert.deepEqual(composeArgs(selectComposeFiles({ cloudflare: true }), ['config', '--quiet']), [
    'compose',
    '--env-file',
    '.env',
    '-f',
    'deploy/docker-compose.yml',
    '-f',
    'deploy/docker-compose.cloudflare.yml',
    'config',
    '--quiet',
  ]);
});

test('expectedGatewayBindings and assertGatewayBindings verify loopback and optional LAN', () => {
  assert.deepEqual(expectedGatewayBindings('192.168.1.10'), [
    { HostIp: '127.0.0.1', HostPort: '8180' },
    { HostIp: '192.168.1.10', HostPort: '8180' },
  ]);
  const actual = {
    '8080/tcp': [
      { HostIp: '127.0.0.1', HostPort: '8180' },
      { HostIp: '192.168.1.10', HostPort: '8180' },
    ],
  };
  assert.doesNotThrow(() => assertGatewayBindings(actual, '192.168.1.10'));
  assert.throws(
    () => assertGatewayBindings({ '8080/tcp': actual['8080/tcp'].slice(0, 1) }, '192.168.1.10'),
    /192\.168\.1\.10:8180/,
  );
});

test('assertBuildSpace and healthWaitAttempts enforce sensible budgets', () => {
  assert.doesNotThrow(() => assertBuildSpace(24 * 1024 ** 3));
  assert.throws(() => assertBuildSpace(10 * 1024 ** 3), /24 GiB/);
  assert.equal(healthWaitAttempts('60s', 2_000), 105);
  assert.equal(healthWaitAttempts('10s', 2_000), 30);
});

test('base compose stays multi-arch and cloudflare overlay enforces HTTPS & tunnel token', async () => {
  const [base, cf, cfNginx] = await Promise.all([
    readFile(new URL('../deploy/docker-compose.yml', import.meta.url), 'utf8'),
    readFile(new URL('../deploy/docker-compose.cloudflare.yml', import.meta.url), 'utf8'),
    readFile(new URL('../deploy/gateway/nginx.cloudflare.conf.template', import.meta.url), 'utf8'),
  ]);

  assert.doesNotMatch(base, /^\s*platform:\s*linux\/arm64$/m);
  assert.match(base, /127\.0\.0\.1:8180:8080/);
  assert.match(cf, /CLOUDFLARE_TUNNEL_TOKEN:\?/);
  assert.match(cf, /SEKEREAGLE_PUBLIC_ORIGIN:\?/);
  assert.match(cf, /SEKEREAGLE_PUBLIC_HOST:\?/);
  assert.match(cf, /volumes:\s*!override/);
  assert.match(cfNginx, /proxy_set_header X-Forwarded-Proto https;/);
  assert.match(cfNginx, /proxy_set_header Host \$\{SEKEREAGLE_PUBLIC_HOST\};/);
  assert.doesNotMatch(cfNginx, /proxy_add_x_forwarded_for/);
  assert.doesNotMatch(cfNginx, /\blimit_req(?:_zone)?\b/);
});

test('deploy.mjs passes a string path to ensureLocalStorageEnvironment only outside preflight', async () => {
  const source = await readFile(new URL('./deploy.mjs', import.meta.url), 'utf8');
  assert.match(source, /const envPath = resolve\(root, '\.env'\);/);
  assert.match(source, /if \(!preflightOnly\) await ensureLocalStorageEnvironment\(envPath\);/);
});
