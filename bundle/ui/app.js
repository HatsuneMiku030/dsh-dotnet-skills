/* dotnet skills — manager page for the DeepSeek Harness .NET skills plugin.
 * Lists the upstream plugin groups and calls the plugin's same-origin api/*
 * endpoints. Plain ES module: no framework, no build step, no external assets. */

// ---------------------------------------------------------------- i18n

// UI strings as [Chinese, English]. Plugin ids, versions, upstream
// descriptions and skill names are API data and stay unchanged in both locales.
const STRINGS = {
  subtitle: ['.NET 团队为 AI 编码代理维护的技能库，来自 GitHub 上的 dotnet/skills 仓库。', 'Agent skills maintained by the .NET team, from the dotnet/skills repository on GitHub.'],
  summaryLabel: ['概览', 'Overview'],
  commit: ['提交', 'commit'],
  notChecked: ['尚未检查上游', 'Upstream not checked yet'],
  cached: ['缓存', 'cached'],
  cachedTitle: ['当前目录来自本地缓存', 'Catalog loaded from the local cache'],
  checkedAt: ['上次检查 {time}', 'Last checked {time}'],
  sourceError: ['上游读取失败：{message}', 'Upstream check failed: {message}'],
  exportPlugin: ['导出插件', 'Export plugin'],
  exportHint: ['把插件打包成 zip，发给别人就能当本地插件安装', 'Package the plugin as a zip another person can install locally'],
  refresh: ['检查更新', 'Check for updates'],
  installAll: ['全部安装', 'Install all'],
  updateAll: ['全部更新', 'Update all'],
  retry: ['重试', 'Retry'],
  busyRefresh: ['正在检查上游…', 'Checking upstream…'],
  busyInstall: ['正在安装…', 'Installing…'],
  busyUpdate: ['正在更新…', 'Updating…'],
  busyRemove: ['正在移除…', 'Removing…'],
  progressStep: ['进行中：{step}', 'In progress: {step}'],
  statPlugins: ['已安装插件', 'Plugins installed'],
  statUpdates: ['可更新', 'Updates available'],
  statInstalledSkills: ['已安装技能', 'Skills installed'],
  statUpstreamSkills: ['上游技能', 'Upstream skills'],
  invocableHint: ['其中 {n} 个可直接调用', '{n} directly invocable'],
  listTitle: ['插件分组', 'Plugin groups'],
  listCount: ['{n} 个', '{n} groups'],
  badgeInstalled: ['已安装', 'Installed'],
  badgeUpdate: ['可更新', 'Update available'],
  badgeMissing: ['未安装', 'Not installed'],
  tagExperimental: ['实验', 'Experimental'],
  tagReference: ['仅参考', 'Reference only'],
  metaSkills: ['{skills} 个技能 · {invocable} 个可直接调用', '{skills} skills · {invocable} directly invocable'],
  installedVersion: ['已装 v{version}', 'v{version} installed'],
  updateHint: ['更新到 v{version}', 'Update to v{version}'],
  install: ['安装', 'Install'],
  update: ['更新', 'Update'],
  remove: ['移除', 'Remove'],
  confirmRemove: ['确认移除', 'Confirm'],
  cancel: ['取消', 'Cancel'],
  removePrompt: ['移除 {id}？', 'Remove {id}?'],
  expand: ['子技能', 'Skills'],
  collapse: ['收起', 'Hide'],
  expandLabel: ['展开 {id} 的子技能', 'Show the skills of {id}'],
  collapseLabel: ['收起 {id} 的子技能', 'Hide the skills of {id}'],
  coverage: ['中文说明：{groups}/{totalGroups} 个分组、{skills}/{totalSkills} 个技能', 'Chinese descriptions: {groups}/{totalGroups} groups, {skills}/{totalSkills} skills'],
  loading: ['正在读取状态…', 'Loading status…'],
  loadFailed: ['无法读取插件状态。', 'Could not load the plugin status.'],
  emptyCatalog: ['上游目录尚未读取，请检查更新。', 'The upstream catalog has not been read yet. Check for updates.'],
  dismiss: ['关闭', 'Dismiss'],
  opFailed: ['操作失败。', 'The operation failed.'],
  noDescription: ['暂无描述', 'No description available'],
  footerBefore: ['技能会以普通技能文件夹的形式写入 ', 'Skills are written as ordinary skill folders to '],
  footerAfter: ['，在 DSH 的每个工作区和会话中可用；新会话无需重启。', ', available in every workspace and conversation of DSH. New sessions need no restart.'],
  footerActivation: [
    '注意：已安装 ≠ 已生效。技能按对话启用——在对话输入框左下方的「.NET 技能」开关里打开，只影响当前这个对话。',
    'Note: installed is not active. Skills are enabled per conversation with the ".NET skills" switch at the bottom-left of the composer; other conversations never see them.',
  ],
};

const LANG_INDEX = /^zh/i.test(navigator.language || '') ? 0 : 1;
const INTL = LANG_INDEX === 0 ? 'zh-CN' : 'en-US';

/** Look up a UI string, substituting `{name}` placeholders. */
function t(key, vars) {
  const pair = STRINGS[key];
  let value = pair ? pair[LANG_INDEX] || pair[0] : key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) {
      value = value.split(`{${name}}`).join(String(replacement));
    }
  }
  return value;
}

// ---------------------------------------------------------------- DOM helpers

const $ = (id) => document.getElementById(id);

/** Create an element. `text` sets textContent; other props become attributes. */
function el(tag, props, children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props || {})) {
    if (value === null || value === undefined) continue;
    if (name === 'class') node.className = value;
    else if (name === 'text') node.textContent = value;
    else if (name.startsWith('on') && typeof value === 'function') node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  for (const child of children || []) {
    if (child !== null && child !== undefined) node.append(child);
  }
  return node;
}

function clear(node) {
  node.textContent = '';
  return node;
}

/** Small button factory; every action is a real <button>. */
function button(label, options = {}) {
  return el('button', {
    type: 'button',
    class: ['btn', options.variant && `btn-${options.variant}`, options.small && 'btn-sm'].filter(Boolean).join(' '),
    text: label,
    title: options.title || null,
    'aria-label': options.ariaLabel || null,
    'data-focus-key': options.focusKey || null,
    disabled: options.disabled ? '' : null,
    onclick: options.onClick || null,
    ...(options.attrs || {}),
  });
}

function focusByKey(key) {
  if (!key) return;
  for (const node of document.querySelectorAll('[data-focus-key]')) {
    if (node.dataset.focusKey === key) {
      node.focus();
      return;
    }
  }
}

const els = {
  page: document.querySelector('.page'),
  subtitle: $('subtitle'),
  source: $('source-line'),
  actions: $('header-actions'),
  errorSlot: $('error-slot'),
  summary: $('summary'),
  list: $('plugin-list'),
  listTitle: $('list-title'),
  listCount: $('list-count'),
  footer: $('footer'),
  status: $('status'),
};

// ---------------------------------------------------------------- state

let state = null;
let loading = true;
let loadError = null;
let busy = null; // { action, ids, label } while a POST is in flight
let opError = null; // error from the most recent action
let dismissedError = null;
let confirmId = null; // plugin awaiting inline remove confirmation
const expanded = new Set();

const BUSY_LABELS = { refresh: 'busyRefresh', install: 'busyInstall', update: 'busyUpdate', remove: 'busyRemove' };

// ---------------------------------------------------------------- theme

function applyTheme(message) {
  const root = document.documentElement;
  if (message.scheme === 'light' || message.scheme === 'dark') root.dataset.theme = message.scheme;
  const tokens = message.tokens;
  if (!tokens || typeof tokens !== 'object') return;
  for (const [name, value] of Object.entries(tokens)) {
    if (name.startsWith('--') && typeof value === 'string' && value !== '') root.style.setProperty(name, value);
  }
}

window.addEventListener('message', (event) => {
  const data = event && event.data;
  if (data && data.type === 'dsh-theme') applyTheme(data);
});

// ---------------------------------------------------------------- API

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function errorText(data, raw, status) {
  const message = data && (data.error || data.message);
  return (typeof message === 'string' && message) || (raw || '').trim() || `HTTP ${status}`;
}

function messageOf(error) {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return String(error === undefined || error === null ? t('opFailed') : error);
}

/** GET api/state — the response body is the StateResponse itself. */
async function getState() {
  const response = await fetch('api/state', { credentials: 'same-origin', headers: { accept: 'application/json' } });
  const raw = await response.text();
  const data = parseJson(raw);
  if (!response.ok) throw new Error(errorText(data, raw, response.status));
  if (!data || typeof data !== 'object') throw new Error((raw || '').trim() || `HTTP ${response.status}`);
  return data;
}

/**
 * POST one action. The page accepts both documented shapes: { ok, error, state }
 * and a bare StateResponse returned at the top level (with optional results).
 */
async function postAction(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  const data = parseJson(raw);
  if (!data || typeof data !== 'object') {
    const failed = !response.ok;
    return { ok: !failed, error: failed ? errorText(null, raw, response.status) : null, state: null };
  }
  const nested = data.state && typeof data.state === 'object' ? data.state : null;
  const direct = !nested && (Array.isArray(data.plugins) || data.source || data.summary) ? data : null;
  const failed = !response.ok || data.ok === false;
  return {
    ok: !failed,
    error: failed ? errorText(data, raw, response.status) : null,
    state: nested || direct,
  };
}

// ---------------------------------------------------------------- formatting

function formatDate(value, withTime) {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(INTL, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' }).format(date);
}

function count(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

function versionOf(value) {
  if (typeof value === 'string' && value) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function pluginId(plugin) {
  return versionOf(plugin && plugin.id) || '';
}

function sourceInfo() {
  return state && state.source && typeof state.source === 'object' ? state.source : {};
}

function pluginList() {
  return state && Array.isArray(state.plugins) ? state.plugins.filter((plugin) => plugin && typeof plugin === 'object') : [];
}

/** Installed-and-updateable, then installed, then not installed; id-sorted. */
function sortedPlugins() {
  const rank = (plugin) => (plugin.installed ? (plugin.installed.updateAvailable === true ? 0 : 1) : 2);
  return pluginList().slice().sort((a, b) => rank(a) - rank(b) || pluginId(a).localeCompare(pluginId(b)));
}

function isHttp(value) {
  return typeof value === 'string' && /^https?:\/\//i.test(value);
}

function commitUrl(source) {
  if (!isHttp(source.htmlUrl) || typeof source.commit !== 'string' || !source.commit) return null;
  try {
    const base = new URL(source.htmlUrl);
    return `${base.origin}${base.pathname.replace(/\/+$/, '')}/commit/${encodeURIComponent(source.commit)}`;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- actions

function currentError() {
  if (opError) return opError;
  const last = state && typeof state.lastError === 'string' && state.lastError ? state.lastError : null;
  return last && last !== dismissedError ? last : null;
}

async function runAction(action, ids, kind) {
  if (busy || loading) return;
  busy = { action, ids: ids || null, label: t(BUSY_LABELS[kind || action] || 'busyInstall') };
  opError = null;
  confirmId = null;
  render();
  let result;
  try {
    result = await postAction(`api/${action}`, action === 'refresh' ? {} : { ids: ids || [] });
  } catch (error) {
    result = { ok: false, error: messageOf(error), state: null };
  }
  let next = result.state;
  if (!next) {
    // A failed or unusual response may omit the state; ask for it once.
    try {
      next = await getState();
    } catch (error) {
      if (!result.error) result.error = messageOf(error);
    }
  }
  busy = null;
  if (next) state = next;
  if (!result.ok) opError = result.error || t('opFailed');
  render();
}

async function initialLoad() {
  loading = true;
  loadError = null;
  state = null;
  busy = null;
  opError = null;
  render();
  try {
    state = await getState();
  } catch (error) {
    loadError = messageOf(error);
  }
  loading = false;
  render();
}

// ---------------------------------------------------------------- render: page chrome

function render(focusKey) {
  document.documentElement.lang = INTL;
  els.subtitle.textContent = t('subtitle');
  renderSource();
  renderActions();
  renderError();
  renderSummary();
  renderList();
  renderFooter();
  renderStatus();
  if (focusKey) focusByKey(focusKey);
}

function renderSource() {
  const box = clear(els.source);
  if (!state) return;
  const source = sourceInfo();
  const repository = typeof source.repository === 'string' && source.repository ? source.repository : 'dotnet/skills';
  const repoHref = isHttp(source.htmlUrl) ? source.htmlUrl : null;
  box.append(repoHref
    ? el('a', { class: 'source-repo', href: repoHref, target: '_blank', rel: 'noopener noreferrer', text: repository })
    : el('span', { class: 'source-repo', text: repository }));

  const separator = () => el('span', { 'aria-hidden': 'true', text: '·' });
  const commit = typeof source.commit === 'string' ? source.commit : '';
  const short = typeof source.shortCommit === 'string' && source.shortCommit ? source.shortCommit : commit.slice(0, 7);
  if (short) {
    const url = commitUrl(source);
    const attrs = { class: 'mono source-commit', text: short, title: commit || null };
    box.append(separator(), el('span', { text: t('commit') }), url
      ? el('a', { ...attrs, href: url, target: '_blank', rel: 'noopener noreferrer' })
      : el('span', attrs));
    const date = formatDate(source.committedAt, false);
    if (date) box.append(separator(), el('span', { text: date }));
  } else {
    box.append(separator(), el('span', { text: t('notChecked') }));
  }
  if (source.fromCache) {
    const checked = formatDate(source.checkedAt, true);
    box.append(el('span', { class: 'tag tag-cache', text: t('cached'), title: checked ? t('checkedAt', { time: checked }) : t('cachedTitle') }));
  }
  if (typeof source.error === 'string' && source.error) {
    box.append(el('span', { class: 'source-error', text: t('sourceError', { message: source.error }) }));
  }
}

function renderActions() {
  const box = clear(els.actions);
  if (!state) return;
  const plugins = pluginList();
  const missing = plugins.filter((plugin) => !plugin.installed);
  const updates = plugins.filter((plugin) => plugin.installed && plugin.installed.updateAvailable === true);
  const disabled = busy !== null;
  const checked = formatDate(sourceInfo().checkedAt, true);
  box.append(button(t('refresh'), {
    variant: 'secondary',
    disabled,
    title: checked ? t('checkedAt', { time: checked }) : null,
    onClick: () => runAction('refresh'),
  }));
  box.append(button(t('exportPlugin'), {
    variant: 'secondary',
    title: t('exportHint'),
    onClick: () => {
      const link = document.createElement('a');
      link.href = 'api/export';
      link.download = '';
      document.body.append(link);
      link.click();
      link.remove();
    },
  }));
  if (missing.length) {
    box.append(button(t('installAll'), {
      variant: missing.length === plugins.length ? 'primary' : 'secondary',
      disabled,
      onClick: () => runAction('install', missing.map(pluginId)),
    }));
  }
  if (updates.length) {
    box.append(button(t('updateAll'), {
      variant: 'primary',
      disabled,
      onClick: () => runAction('install', updates.map(pluginId), 'update'),
    }));
  }
}

function renderError() {
  const box = clear(els.errorSlot);
  const message = currentError();
  if (!message) return;
  box.append(el('div', { class: 'banner', role: 'alert' }, [
    el('p', { class: 'banner-text', text: message }),
    button(t('dismiss'), {
      variant: 'ghost',
      small: true,
      ariaLabel: t('dismiss'),
      onClick: () => {
        dismissedError = message;
        opError = null;
        render();
      },
    }),
  ]));
}

function renderSummary() {
  const box = clear(els.summary);
  if (!state) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.setAttribute('aria-label', t('summaryLabel'));
  const plugins = pluginList();
  const summary = state.summary && typeof state.summary === 'object' ? state.summary : {};
  const installed = plugins.filter((plugin) => plugin.installed);
  const updateable = installed.filter((plugin) => plugin.installed.updateAvailable === true);
  const installedSkills = count(summary.installedSkills,
    installed.reduce((sum, plugin) => sum + count(plugin.installed.skillCount, 0), 0));
  const availableSkills = count(summary.availableSkills, plugins.reduce((sum, plugin) => sum + count(plugin.skillCount, 0), 0));
  const invocableSkills = count(summary.invocableSkills, plugins.reduce((sum, plugin) => sum + count(plugin.invocableCount, 0), 0));
  const stats = [
    { label: t('statPlugins'), value: count(summary.installedPlugins, installed.length), suffix: `/${count(summary.totalPlugins, plugins.length)}` },
    { label: t('statUpdates'), value: count(summary.updateablePlugins, updateable.length), warn: updateable.length > 0 },
    { label: t('statInstalledSkills'), value: installedSkills },
    { label: t('statUpstreamSkills'), value: availableSkills, hint: t('invocableHint', { n: invocableSkills }) },
  ];
  for (const stat of stats) {
    box.append(el('div', { class: 'stat' }, [
      el('div', { class: `stat-value${stat.warn ? ' is-warn' : ''}` }, [
        el('span', { text: String(stat.value) }),
        stat.suffix ? el('span', { class: 'stat-suffix', text: stat.suffix }) : null,
      ]),
      el('div', { class: 'stat-label', text: stat.label }),
      stat.hint ? el('div', { class: 'stat-hint', text: stat.hint }) : null,
    ]));
  }
}

// ---------------------------------------------------------------- render: plugin list

function skeleton() {
  const fragment = document.createDocumentFragment();
  for (let index = 0; index < 5; index += 1) {
    fragment.append(el('div', { class: 'skeleton-row', 'aria-hidden': 'true' }, [
      el('div', { class: 'sk sk-title' }),
      el('div', { class: 'sk sk-desc' }),
      el('div', { class: 'sk sk-meta' }),
    ]));
  }
  return fragment;
}

function stateBadge(installed, updateable) {
  const [key, tone] = !installed
    ? ['badgeMissing', 'missing']
    : updateable ? ['badgeUpdate', 'update'] : ['badgeInstalled', 'installed'];
  return el('span', { class: `badge badge-${tone}`, text: t(key) });
}

function renderSkills(skills, id) {
  const list = el('ul', { class: 'skills', id });
  for (const skill of skills) {
    const name = typeof skill.name === 'string' && skill.name ? skill.name : '—';
    const english = typeof skill.description === 'string' && skill.description ? skill.description : null;
    const chinese = typeof skill.descriptionZh === 'string' && skill.descriptionZh ? skill.descriptionZh : null;
    list.append(el('li', { class: 'skill' }, [
      el('div', { class: 'skill-head' }, [
        el('span', { class: 'skill-name mono', text: name }),
        skill.invocable === false ? el('span', { class: 'tag tag-ref', text: t('tagReference') }) : null,
      ]),
      chinese || english
        ? el('p', { class: 'skill-desc', text: chinese || english })
        : null,
      chinese && english
        ? el('p', { class: 'skill-desc-en', text: english, title: english })
        : null,
    ]));
  }
  return list;
}

function renderPlugin(plugin, index) {
  const id = pluginId(plugin);
  const installed = plugin.installed && typeof plugin.installed === 'object' ? plugin.installed : null;
  const updateable = Boolean(installed && installed.updateAvailable === true);
  const version = versionOf(plugin.version);
  const skills = Array.isArray(plugin.skills) ? plugin.skills.filter((skill) => skill && typeof skill === 'object') : [];
  const isOpen = expanded.has(id);
  const skillsId = `plugin-skills-${index}`;
  const disabled = busy !== null;

  const head = el('div', { class: 'plugin-head' }, [
    el('span', { class: 'plugin-id mono', text: id || '—' }),
    typeof plugin.labelZh === 'string' && plugin.labelZh ? el('span', { class: 'plugin-label-zh', text: plugin.labelZh }) : null,
    version ? el('span', { class: 'plugin-version mono', text: `v${version}` }) : null,
    stateBadge(installed, updateable),
    plugin.official === false ? el('span', { class: 'tag', text: t('tagExperimental') }) : null,
  ]);

  const descriptionEn = typeof plugin.description === 'string' && plugin.description ? plugin.description : null;
  const descriptionZh = typeof plugin.descriptionZh === 'string' && plugin.descriptionZh ? plugin.descriptionZh : null;
  const copy = el('div', { class: 'plugin-copy' }, [
    descriptionZh ? el('p', { class: 'plugin-desc-zh', text: descriptionZh }) : null,
    descriptionEn ? el('p', { class: 'plugin-desc', text: descriptionEn, title: descriptionEn }) : null,
    !descriptionZh && !descriptionEn ? el('p', { class: 'plugin-desc', text: t('noDescription') }) : null,
  ]);
  const meta = [
    el('span', { text: t('metaSkills', { skills: count(plugin.skillCount, skills.length), invocable: count(plugin.invocableCount, 0) }) }),
  ];
  if (installed) {
    const installedVersion = versionOf(installed.version);
    if (installedVersion) meta.push(el('span', { class: 'meta-installed', text: t('installedVersion', { version: installedVersion }) }));
    if (updateable && version) meta.push(el('span', { class: 'meta-update', text: t('updateHint', { version }) }));
  }

  const actions = el('div', { class: 'plugin-actions' });
  if (confirmId === id) {
    actions.append(
      el('span', { class: 'confirm-text', text: t('removePrompt', { id }) }),
      button(t('confirmRemove'), {
        variant: 'danger-solid',
        small: true,
        disabled,
        focusKey: `confirm:${id}`,
        onClick: () => runAction('remove', [id]),
      }),
      button(t('cancel'), {
        variant: 'ghost',
        small: true,
        disabled,
        focusKey: `cancel:${id}`,
        onClick: () => {
          confirmId = null;
          render(`remove:${id}`);
        },
      }),
    );
  } else {
    if (!installed) {
      actions.append(button(t('install'), {
        variant: 'primary',
        small: true,
        disabled,
        focusKey: `install:${id}`,
        onClick: () => runAction('install', [id]),
      }));
    }
    if (updateable) {
      actions.append(button(t('update'), {
        variant: 'primary',
        small: true,
        disabled,
        focusKey: `update:${id}`,
        onClick: () => runAction('install', [id], 'update'),
      }));
    }
    if (installed) {
      actions.append(button(t('remove'), {
        variant: 'danger',
        small: true,
        disabled,
        focusKey: `remove:${id}`,
        onClick: () => {
          confirmId = id;
          render(`confirm:${id}`);
        },
      }));
    }
    if (skills.length) {
      actions.append(button(`${isOpen ? t('collapse') : t('expand')} ${skills.length}`, {
        variant: 'ghost',
        small: true,
        disabled,
        ariaLabel: t(isOpen ? 'collapseLabel' : 'expandLabel', { id }),
        attrs: { 'aria-expanded': isOpen ? 'true' : 'false', 'aria-controls': skillsId },
        focusKey: `skills:${id}`,
        onClick: () => {
          if (expanded.has(id)) expanded.delete(id);
          else expanded.add(id);
          render(`skills:${id}`);
        },
      }));
    }
  }

  const article = el('article', { class: 'plugin' }, [
    el('div', { class: 'plugin-main' }, [
      head,
      copy,
      el('div', { class: 'plugin-meta' }, meta),
    ]),
    actions,
  ]);
  if (isOpen && skills.length) {
    article.append(el('div', { class: 'plugin-skills' }, [renderSkills(skills, skillsId)]));
  }
  return article;
}

function renderList() {
  const box = clear(els.list);
  els.listTitle.textContent = t('listTitle');
  els.listCount.textContent = state ? t('listCount', { n: pluginList().length }) : '';
  els.list.setAttribute('aria-busy', loading ? 'true' : 'false');

  if (loading) {
    box.append(skeleton());
    return;
  }
  if (loadError) {
    box.append(el('div', { class: 'state-block' }, [
      el('p', { class: 'state-title', text: t('loadFailed') }),
      el('p', { class: 'state-detail mono', text: loadError }),
      button(t('retry'), { variant: 'primary', onClick: () => initialLoad() }),
    ]));
    return;
  }
  if (!state) return;
  const plugins = sortedPlugins();
  if (!plugins.length) {
    box.append(el('div', { class: 'state-block' }, [
      el('p', { class: 'state-title', text: t('emptyCatalog') }),
      button(t('retry'), { variant: 'primary', disabled: Boolean(busy), onClick: () => runAction('refresh') }),
    ]));
    return;
  }
  plugins.forEach((plugin, index) => box.append(renderPlugin(plugin, index)));
}

// ---------------------------------------------------------------- render: footer & status

function renderFooter() {
  const box = clear(els.footer);
  if (!state) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const storage = state.storage && typeof state.storage === 'object' ? state.storage : {};
  const skillsDir = typeof storage.skillsDir === 'string' && storage.skillsDir ? storage.skillsDir : '—';
  box.append(
    el('span', { text: t('footerBefore') }),
    el('code', { class: 'mono footer-path', text: skillsDir }),
    el('span', { text: t('footerAfter') }),
  );
  const localization = state.localization && typeof state.localization === 'object' ? state.localization : null;
  if (localization) {
    const summary = state.summary && typeof state.summary === 'object' ? state.summary : {};
    box.append(el('span', { class: 'footer-coverage', text: t('coverage', {
      groups: count(localization.groups, 0),
      totalGroups: count(summary.totalPlugins, pluginList().length),
      skills: count(localization.skills, 0),
      totalSkills: count(summary.availableSkills, 0),
    }) }));
  }
  box.append(el('span', { class: 'footer-coverage', text: t('footerActivation') }));
}

function renderStatus() {
  const box = clear(els.status);
  let message = null;
  if (loading) {
    message = t('loading');
  } else if (busy) {
    const step = state && state.operation && typeof state.operation.step === 'string' ? state.operation.step : null;
    message = step ? t('progressStep', { step }) : busy.label;
  } else if (state && state.operation && typeof state.operation === 'object') {
    const step = typeof state.operation.step === 'string' && state.operation.step ? state.operation.step : null;
    message = step ? t('progressStep', { step }) : null;
  }
  if (!message) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  box.append(el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('span', { text: message }));
}

// ---------------------------------------------------------------- boot

initialLoad();
