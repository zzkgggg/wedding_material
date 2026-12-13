const baseUrl = process.env.SEKEREAGLE_BASE_URL ?? 'http://localhost:8180';
const adminEmail = process.env.SMOKE_ADMIN_EMAIL ?? '';
const adminPassword = process.env.SMOKE_ADMIN_PASSWORD ?? '';
const origin = new URL(baseUrl).origin;

if (!adminEmail || !adminPassword) {
  throw new Error('SMOKE_ADMIN_EMAIL and SMOKE_ADMIN_PASSWORD are required');
}
if (origin !== 'http://localhost:8180') {
  throw new Error(`拒绝对非本机独立实例运行 smoke: ${origin}`);
}

function cookiesFrom(response) {
  const values =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? ''];
  return values
    .map((value) => value.split(';', 1)[0])
    .filter(Boolean)
    .join('; ');
}

async function api(path, { method = 'GET', cookie = '', bearer = '', body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      origin,
      ...(cookie ? { cookie } : {}),
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => null);
  return { response, payload };
}

const adminLogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email: adminEmail, password: adminPassword },
});
if (!adminLogin.response.ok) throw new Error(`管理员登录失败: ${adminLogin.response.status}`);
const adminCookie = cookiesFrom(adminLogin.response);

const suffix = Date.now().toString(36);
const email = `smoke.${suffix}@smoke.invalid`;
const oldPassword = `Old-smoke-${suffix}-password`;
const newPassword = `New-smoke-${suffix}-password`;
const created = await api('/api/admin/users', {
  method: 'POST',
  cookie: adminCookie,
  body: { email, username: `smoke-user-${suffix}`, password: oldPassword, role: 'USER' },
});
if (created.response.status !== 201)
  throw new Error(`创建测试用户失败: ${created.response.status}`);
const userId = created.payload?.user?.id;
if (typeof userId !== 'string') throw new Error('创建用户响应缺少 user.id');
if (created.payload?.user?.username !== `smoke-user-${suffix}`)
  throw new Error('创建用户响应缺少正确的 user.username');

const userLogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email, password: oldPassword },
});
if (!userLogin.response.ok) throw new Error(`测试用户登录失败: ${userLogin.response.status}`);
const userCookie = cookiesFrom(userLogin.response);

const refreshAttempts = await Promise.all([
  api('/api/auth/refresh', { method: 'POST', cookie: userCookie }),
  api('/api/auth/refresh', { method: 'POST', cookie: userCookie }),
]);
const refreshStatuses = refreshAttempts.map(({ response }) => response.status).sort();
if (refreshStatuses.join(',') !== '201,401') {
  throw new Error(`并发刷新没有做到单次轮换: ${refreshStatuses.join(',')}`);
}
const replayedSession = await api('/api/auth/me', { cookie: userCookie });
if (replayedSession.response.status !== 401) {
  throw new Error('并发刷新触发重放保护后旧会话家族未失效');
}

const freshLogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email, password: oldPassword },
});
if (!freshLogin.response.ok)
  throw new Error(`重登录后测试用户登录失败: ${freshLogin.response.status}`);
const freshUserCookie = cookiesFrom(freshLogin.response);

const renamed = await api('/api/auth/me/username', {
  method: 'PATCH',
  cookie: freshUserCookie,
  body: { username: `renamed-${suffix}` },
});
if (!renamed.response.ok || renamed.payload?.user?.username !== `renamed-${suffix}`)
  throw new Error(`修改用户名失败: ${renamed.response.status}`);

const removedTokens = await api('/api/tokens', { cookie: freshUserCookie });
if (removedTokens.response.status !== 404) throw new Error('已删除的 /api/tokens 仍可访问');
const removedBackup = await api('/api/backup/status', { cookie: adminCookie });
if (removedBackup.response.status !== 404) throw new Error('已删除的 /api/backup/status 仍可访问');
const rejectedBearer = await api('/api/auth/me', { bearer: 'sea_pat_removed' });
if (rejectedBearer.response.status !== 401) throw new Error('外部连接令牌认证未被拒绝');

const reset = await api(`/api/admin/users/${userId}/password`, {
  method: 'PATCH',
  cookie: adminCookie,
  body: { newPassword },
});
if (!reset.response.ok) throw new Error(`重置密码失败: ${reset.response.status}`);
const revokedSession = await api('/api/auth/me', { cookie: freshUserCookie });
if (revokedSession.response.status !== 401) throw new Error('重置密码后旧会话未失效');

const relogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email, password: newPassword },
});
if (!relogin.response.ok) throw new Error('新密码登录失败');

const disabled = await api(`/api/admin/users/${userId}/disabled`, {
  method: 'PATCH',
  cookie: adminCookie,
  body: { disabled: true },
});
if (!disabled.response.ok) throw new Error(`停用用户失败: ${disabled.response.status}`);
const disabledLogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email, password: newPassword },
});
if (disabledLogin.response.status !== 403) throw new Error('停用用户仍可登录');

const rejectedOrigin = await fetch(`${baseUrl}/api/auth/login`, {
  method: 'POST',
  headers: { origin: 'http://untrusted.invalid', 'content-type': 'application/json' },
  body: JSON.stringify({ email: adminEmail, password: adminPassword }),
});
if (rejectedOrigin.status !== 403) throw new Error('跨站 Origin 未被拒绝');

const invalidLogin = await api('/api/auth/login', {
  method: 'POST',
  body: { email: `missing.${suffix}@smoke.invalid`, password: 'never-a-real-password' },
});
if (invalidLogin.response.status !== 401) throw new Error('无效登录未返回 401');

process.stdout.write('SekerGallery auth smoke passed\n');
