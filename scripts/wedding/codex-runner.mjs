import { Buffer } from 'node:buffer';
import console from 'node:console';
import { setInterval, clearInterval } from 'node:timers';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

export async function codex({ prompt, schema, images = [], model }) {
  const dir = await mkdtemp(join(tmpdir(), 'yiwan-interview-'));
  try {
    await writeFile(join(dir, 'result.json'), JSON.stringify(schema), { mode: 0o600 });
    const args = [
      'exec',
      '--skip-git-repo-check',
      '--ephemeral',
      '--ignore-user-config',
      '--ignore-rules',
      '--sandbox',
      'read-only',
      '-c',
      'web_search="disabled"',
      '-c',
      'project_doc_max_bytes=0',
      '-c',
      'model_reasoning_effort="low"',
      '--output-schema',
      'result.json',
    ];
    for (const feature of [
      'shell_tool',
      'unified_exec',
      'multi_agent',
      'apps',
      'plugins',
      'view_image',
      'shell_snapshot',
    ])
      args.push('--disable', feature);
    if (model) args.push('--model', model);
    for (const [i, image] of images.entries()) {
      const path = join(dir, i + '.jpg');
      await writeFile(path, Buffer.from(image, 'base64'), { mode: 0o600 });
      args.push('--image', path);
    }
    const { PATH, HOME, LANG, CODEX_HOME } = process.env;
    const child = spawn('codex', [...args, '-'], {
      cwd: dir,
      env: { PATH, HOME, LANG, CODEX_HOME },
      timeout: Number(process.env.WEDDING_MODEL_TIMEOUT_MS || 600000),
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const status = new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
    const output = [];
    let bytes = 0;
    for await (const part of child.stdout) {
      bytes += part.length;
      if (bytes > Number(process.env.WEDDING_RESULT_BYTES || 8388608)) {
        child.kill();
        throw Error('Codex 返回过大');
      }
      output.push(part);
    }
    if ((await status) !== 0) throw Error('Codex 执行失败');
    return JSON.parse(Buffer.concat(output).toString('utf8'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  const token = process.env.WEDDING_RUNNER_TOKEN;
  if (!token || token.length < 32) throw Error('请设置 WEDDING_RUNNER_TOKEN');
  const host = 'http://127.0.0.1:' + Number(process.env.WEDDING_RUNNER_PORT || 37921);
  async function call(route, body) {
    const response = await fetch(host + route, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error('执行进程无法连接');
    return response.json();
  }
  console.log('婚策 Codex 已启动，等待本机任务');
  for (;;) {
    try {
      const job = await call('/claim', {});
      if (!job.id) {
        await delay(2000);
        continue;
      }
      const beat = setInterval(() => void call('/heartbeat', { id: job.id }).catch(() => {}), 4000);
      try {
        let result;
        try {
          result = await codex(job);
        } catch {
          console.error('Codex 未返回有效结果，请核对 CLI 登录与模型配置');
        }
        await call('/finish', { id: job.id, result });
      } finally {
        clearInterval(beat);
      }
    } catch {
      await delay(5000);
    }
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
