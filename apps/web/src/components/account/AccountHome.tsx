import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createEagleQueryKeys } from '../eagle/eagle-query-keys';
import { isAcceptedOperation } from '../../lib/accepted-operation';
import { useLibraryWorkspace } from '../../lib/library-workspace';
import { getLocale, t } from '../../i18n';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { IconEye, IconLock, IconLogout, IconTags, IconUser } from '@tabler/icons-react';
import { request } from '../../lib/api-client';
import type { User } from '../../App';
import {
  DEFAULT_PRIVACY_VISIBILITY,
  type PrivacyVisibilityState,
} from '../../lib/privacy-visibility-api';
import { type EaglePrivacyTagOption } from '../../lib/eagle-privacy-api';

type AccountSection = 'PROFILE' | 'PRIVACY' | 'SECURITY';
const ACCOUNT_SECTIONS: ReadonlyArray<{ id: AccountSection; label: string }> = [
  { id: 'PROFILE', label: t('资料') },
  { id: 'PRIVACY', label: t('隐私') },
  { id: 'SECURITY', label: t('安全') },
];

export function AccountHome({
  user,
  onUserUpdated,
  onPasswordChanged,
  onLogout,
  privacyVisibility: providedPrivacyVisibility,
  onPrivacyVisibilityChange,
  onPrivacyRulesChange,
  privacyExtras,
}: {
  user: User;
  onUserUpdated?: (user: User) => void;
  onPasswordChanged: () => Promise<void>;
  onLogout: () => void;
  privacyVisibility?: PrivacyVisibilityState;
  onPrivacyVisibilityChange?: (state: PrivacyVisibilityState) => void;
  onPrivacyRulesChange?: () => void;
  privacyExtras?: ReactNode;
}) {
  const {
    ownerId,
    libraryMode,
    api: {
      getPrivacyVisibility,
      updatePrivacyVisibility,
      getEaglePrivacySettings,
      listEaglePrivacyTagOptions,
      updateEaglePrivacySettings,
    },
  } = useLibraryWorkspace();

  const [activeSection, setActiveSection] = useState<AccountSection>('PROFILE');
  const [usernameDraft, setUsernameDraft] = useState(user.username);
  const [usernameSaving, setUsernameSaving] = useState(false);
  const [usernameError, setUsernameError] = useState('');
  const [usernameNotice, setUsernameNotice] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [localPrivacyVisibility, setLocalPrivacyVisibility] = useState(DEFAULT_PRIVACY_VISIBILITY);
  const [privacyLoading, setPrivacyLoading] = useState(providedPrivacyVisibility === undefined);
  const [privacyError, setPrivacyError] = useState('');
  const [privacyNotice, setPrivacyNotice] = useState('');
  const [privacyTagEditorOpen, setPrivacyTagEditorOpen] = useState(false);
  const [privacyTagOptions, setPrivacyTagOptions] = useState<EaglePrivacyTagOption[]>([]);
  const [privateTagIds, setPrivateTagIds] = useState<string[]>([]);
  const [draftPrivateTagIds, setDraftPrivateTagIds] = useState<string[]>([]);
  const [privacyTagQuery, setPrivacyTagQuery] = useState('');
  const [privacyTagsLoading, setPrivacyTagsLoading] = useState(false);
  const [privacyTagsSaving, setPrivacyTagsSaving] = useState(false);
  const [privacyTagsLoaded, setPrivacyTagsLoaded] = useState(false);
  const client = useQueryClient();
  const privacySettingsKey = [
    ...createEagleQueryKeys(ownerId, libraryMode).root,
    'privacy-settings',
  ];
  const previousPrivateTags = useRef<string[]>([]);

  useEffect(() => {
    setUsernameDraft(user.username);
  }, [user.username]);

  const privacySettings = useQuery({
    queryKey: privacySettingsKey,
    queryFn: getEaglePrivacySettings,
    enabled: privacyTagsLoaded,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (!privacySettings.data) return;
    const ids = privacySettings.data.tagIds;
    const previous = previousPrivateTags.current;
    setDraftPrivateTagIds((draft) =>
      JSON.stringify(draft) === JSON.stringify(previous) ||
      JSON.stringify(draft) === JSON.stringify(ids)
        ? ids
        : draft,
    );
    setPrivateTagIds(ids);
    previousPrivateTags.current = ids;
  }, [privacySettings.data]);
  const privacyVisibility = providedPrivacyVisibility ?? localPrivacyVisibility;
  const setPrivacyVisibility = onPrivacyVisibilityChange ?? setLocalPrivacyVisibility;
  useEffect(() => {
    setPrivacyTagEditorOpen(false);
    setPrivacyTagOptions([]);
    setPrivacyTagsLoaded(false);
  }, [privacyVisibility.enabled]);

  function handleSectionKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % ACCOUNT_SECTIONS.length;
    if (event.key === 'ArrowLeft')
      nextIndex = (index - 1 + ACCOUNT_SECTIONS.length) % ACCOUNT_SECTIONS.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = ACCOUNT_SECTIONS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const section = ACCOUNT_SECTIONS[nextIndex];
    setActiveSection(section.id);
    document.getElementById(`account-tab-${section.id.toLowerCase()}`)?.focus();
  }

  useEffect(() => {
    if (providedPrivacyVisibility !== undefined) return;
    setPrivacyLoading(true);
    void getPrivacyVisibility()
      .then(setLocalPrivacyVisibility)
      .catch((cause) =>
        setPrivacyError(cause instanceof Error ? cause.message : t('加载隐私设置失败')),
      )
      .finally(() => setPrivacyLoading(false));
  }, [providedPrivacyVisibility]);

  async function saveUsername(event: FormEvent) {
    event.preventDefault();
    setUsernameError('');
    setUsernameNotice('');
    const trimmed = usernameDraft.trim().replace(/\s+/g, ' ');
    if (!trimmed) {
      setUsernameError(t('用户名不能为空。'));
      return;
    }
    setUsernameSaving(true);
    try {
      const result = await request<{ user: User }>('/api/auth/me/username', {
        method: 'PATCH',
        body: JSON.stringify({ username: trimmed }),
      });
      setUsernameDraft(result.user.username);
      onUserUpdated?.(result.user);
      void client.invalidateQueries({ queryKey: ['eagle', ownerId] });
      setUsernameNotice(t('用户名已更新。'));
    } catch (cause) {
      setUsernameError(cause instanceof Error ? cause.message : t('更新用户名失败'));
    } finally {
      setUsernameSaving(false);
    }
  }

  async function changePrivacyVisibility(enabled: boolean, durationHours: number) {
    setPrivacyLoading(true);
    setPrivacyError('');
    try {
      setPrivacyVisibility(await updatePrivacyVisibility(enabled, durationHours));
    } catch (cause) {
      setPrivacyError(cause instanceof Error ? cause.message : t('更新隐私设置失败'));
    } finally {
      setPrivacyLoading(false);
    }
  }
  async function openPrivacyTagEditor() {
    if (privacyTagEditorOpen) {
      setPrivacyTagEditorOpen(false);
      return;
    }
    setPrivacyTagEditorOpen(true);
    setPrivacyTagsLoading(true);
    setPrivacyError('');
    try {
      const [settings, tags] = await Promise.all([
        getEaglePrivacySettings(),
        listEaglePrivacyTagOptions(),
      ]);
      client.setQueryData(privacySettingsKey, settings);
      setPrivateTagIds(settings.tagIds);
      setDraftPrivateTagIds(settings.tagIds);
      setPrivacyTagOptions(tags);
      setPrivacyTagsLoaded(true);
    } catch (cause) {
      setPrivacyError(cause instanceof Error ? cause.message : t('加载私密标签失败'));
    } finally {
      setPrivacyTagsLoading(false);
    }
  }
  async function savePrivacyTags(event: FormEvent) {
    event.preventDefault();
    setPrivacyTagsSaving(true);
    setPrivacyError('');
    setPrivacyNotice('');
    try {
      const settings = await updateEaglePrivacySettings(draftPrivateTagIds, privateTagIds);
      if (isAcceptedOperation(settings)) {
        setPrivacyNotice(t('任务已加入后台队列，可在任务中心查看进度。'));
        return;
      }
      client.setQueryData(privacySettingsKey, settings);
      setPrivateTagIds(settings.tagIds);
      setDraftPrivateTagIds(settings.tagIds);
      onPrivacyRulesChange?.();
    } catch (cause) {
      setPrivacyError(cause instanceof Error ? cause.message : t('保存私密标签失败'));
    } finally {
      setPrivacyTagsSaving(false);
    }
  }
  const draftPrivateTagIdSet = useMemo(() => new Set(draftPrivateTagIds), [draftPrivateTagIds]);
  const visiblePrivacyTags = useMemo(() => {
    const query = privacyTagQuery.normalize('NFKC').trim().toLocaleLowerCase();
    return privacyTagOptions.filter((tag) => {
      if (!query) return true;
      return [tag.name, tag.pinyin, tag.pinyinInitials].some((value) =>
        value.normalize('NFKC').toLocaleLowerCase().includes(query),
      );
    });
  }, [privacyTagOptions, privacyTagQuery]);

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    setPasswordError('');
    if (newPassword !== confirmPassword) {
      setPasswordError(t('两次输入的新密码不一致。'));
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordError(t('新密码不能与当前密码相同。'));
      return;
    }
    setChangingPassword(true);
    try {
      await request('/api/auth/me/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      await onPasswordChanged();
    } catch (cause) {
      setPasswordError(cause instanceof Error ? cause.message : t('修改密码失败'));
    } finally {
      setChangingPassword(false);
    }
  }

  return (
    <section className="account-page" data-testid="account-page">
      <header className="account-page-header">
        <div>
          <h1>{t('个人账号')}</h1>
          <p>
            {user.username} · {user.email} · {user.role === 'ADMIN' ? t('管理员') : t('成员')}
          </p>
        </div>
        <button className="quiet-button" type="button" onClick={onLogout}>
          <IconLogout size={17} />
          {' ' + t('退出登录') + ' '}
        </button>
      </header>

      <nav className="account-section-tabs" role="tablist" aria-label={t('账号设置分类')}>
        {ACCOUNT_SECTIONS.map((section, index) => {
          const isActive = activeSection === section.id;
          return (
            <button
              key={section.id}
              id={`account-tab-${section.id.toLowerCase()}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls="account-section-panel"
              tabIndex={isActive ? 0 : -1}
              onClick={() => setActiveSection(section.id)}
              onKeyDown={(event) => handleSectionKeyDown(event, index)}
            >
              {section.label}
            </button>
          );
        })}
      </nav>

      <div
        id="account-section-panel"
        className="account-content"
        role="tabpanel"
        aria-labelledby={`account-tab-${activeSection.toLowerCase()}`}
      >
        {activeSection === 'PROFILE' ? (
          <section className="account-panel" id="profile">
            <div className="panel-heading">
              <div>
                <h2>{t('基本资料')}</h2>
                <p>{t('用户名会显示在你上传的每一张素材详情与查看器中。')}</p>
              </div>
              <IconUser size={22} />
            </div>
            <form className="password-form" onSubmit={(event) => void saveUsername(event)}>
              <label>
                {' ' + t('邮箱') + ' '}
                <input type="email" value={user.email} readOnly disabled />
              </label>
              <label>
                {' ' + t('用户名') + ' '}
                <input
                  type="text"
                  value={usernameDraft}
                  onChange={(event) => setUsernameDraft(event.target.value)}
                  minLength={1}
                  maxLength={64}
                  placeholder={t('例如：张三')}
                  required
                />
              </label>
              {usernameNotice ? <p role="status">{usernameNotice}</p> : null}
              {usernameError ? <p className="auth-error">{usernameError}</p> : null}
              <button
                className="primary-button password-submit"
                type="submit"
                disabled={usernameSaving}
              >
                {usernameSaving ? t('正在保存…') : t('保存用户名')}
              </button>
            </form>
          </section>
        ) : null}

        {activeSection === 'PRIVACY' ? (
          <section className="account-panel privacy-panel" id="privacy">
            <div className="panel-heading">
              <div>
                <h2>{t('隐私内容')}</h2>
                <p>{t('关闭时，私密内容不会出现在图库、搜索、标签、智能文件夹或推荐中。')}</p>
              </div>
              <IconEye size={22} />
            </div>
            <div className="privacy-controls">
              <label className="privacy-switch-row">
                <span>
                  <strong>{t('显示隐私内容')}</strong>
                  <small>
                    {privacyVisibility.enabled && privacyVisibility.expiresAt
                      ? t('将于 {{value1}} 自动关闭', {
                          value1: new Date(privacyVisibility.expiresAt).toLocaleString(getLocale()),
                        })
                      : t('当前浏览器中保持隐藏')}
                  </small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={t('显示隐私内容')}
                  checked={privacyVisibility.enabled}
                  disabled={privacyLoading}
                  onChange={(event) =>
                    void changePrivacyVisibility(
                      event.currentTarget.checked,
                      privacyVisibility.durationHours,
                    )
                  }
                />
              </label>
              <label className="privacy-duration-field">
                {' ' + t('自动关闭时间') + ' '}
                <select
                  aria-label={t('自动关闭时间')}
                  value={privacyVisibility.durationHours}
                  disabled={privacyLoading}
                  onChange={(event) =>
                    void changePrivacyVisibility(
                      privacyVisibility.enabled,
                      Number(event.currentTarget.value),
                    )
                  }
                >
                  {[1, 3, 6, 12, 24].map((hours) => (
                    <option key={hours} value={hours}>
                      {hours}
                      {' ' + t('小时') + ' '}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {privacyExtras}
            {!privacyVisibility.enabled && <p>{t('开启显示隐私内容后，可管理全部私密标签。')}</p>}
            <div className="privacy-tag-settings">
              <div>
                <span className="privacy-tag-heading">
                  <IconTags size={16} />
                  <strong>{t('私密标签')}</strong>
                </span>
                <small>
                  {privacyTagsLoaded
                    ? t('已选择 {{value1}} 个私密标签', { value1: privateTagIds.length })
                    : t('拥有任一所选标签的内容会自动进入私密。')}
                </small>
              </div>
              <button
                className="quiet-button"
                type="button"
                onClick={() => void openPrivacyTagEditor()}
              >
                {privacyTagEditorOpen ? t('收起私密标签') : t('管理私密标签')}
              </button>
            </div>
            {privacyTagEditorOpen ? (
              <form
                className="privacy-tag-editor"
                onSubmit={(event) => void savePrivacyTags(event)}
              >
                <input
                  type="search"
                  aria-label={t('搜索私密标签')}
                  placeholder={t('搜索名称、拼音或首字母')}
                  value={privacyTagQuery}
                  onChange={(event) => setPrivacyTagQuery(event.target.value)}
                />
                {privacyTagsLoading ? (
                  <p>{t('正在加载私密标签…')}</p>
                ) : visiblePrivacyTags.length ? (
                  <div className="privacy-tag-list">
                    {visiblePrivacyTags.map((tag) => (
                      <label key={tag.id}>
                        <input
                          type="checkbox"
                          aria-label={tag.name}
                          checked={draftPrivateTagIdSet.has(tag.id)}
                          onChange={() =>
                            setDraftPrivateTagIds((current) =>
                              current.includes(tag.id)
                                ? current.filter((id) => id !== tag.id)
                                : [...current, tag.id],
                            )
                          }
                        />
                        <span
                          className="privacy-tag-color"
                          style={tag.color ? { backgroundColor: tag.color } : undefined}
                        />
                        <span>{tag.name}</span>
                      </label>
                    ))}
                  </div>
                ) : (
                  <p>{privacyTagOptions.length ? t('没有匹配的标签') : t('还没有人工标签')}</p>
                )}
                <div className="privacy-tag-actions">
                  <span>{t('匹配任意一个标签即可进入私密')}</span>
                  <button
                    className="primary-button"
                    type="submit"
                    disabled={privacyTagsLoading || privacyTagsSaving}
                  >
                    {privacyTagsSaving ? t('正在保存…') : t('保存私密标签')}
                  </button>
                </div>
              </form>
            ) : null}
            {privacyNotice && <p role="status">{privacyNotice}</p>}
            {privacyError ? <p className="auth-error">{privacyError}</p> : null}
          </section>
        ) : null}

        {activeSection === 'SECURITY' ? (
          <section className="account-panel" id="security">
            <div className="panel-heading">
              <div>
                <h2>{t('修改密码')}</h2>
                <p>{t('修改成功后会退出所有登录设备。')}</p>
              </div>
              <IconLock size={22} />
            </div>
            <form className="password-form" onSubmit={(event) => void changePassword(event)}>
              <label>
                {' ' + t('当前密码') + ' '}
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  minLength={6}
                  maxLength={128}
                  autoComplete="current-password"
                  required
                />
              </label>
              <div className="password-grid">
                <label>
                  {' ' + t('新密码') + ' '}
                  <input
                    type="password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    required
                  />
                </label>
                <label>
                  {' ' + t('确认新密码') + ' '}
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    required
                  />
                </label>
              </div>
              {passwordError ? <p className="auth-error">{passwordError}</p> : null}
              <button
                className="primary-button password-submit"
                type="submit"
                disabled={changingPassword}
              >
                {changingPassword ? t('正在修改…') : t('更新密码')}
              </button>
            </form>
          </section>
        ) : null}
      </div>
    </section>
  );
}
