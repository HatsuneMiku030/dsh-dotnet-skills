// dotnet skills · DeepSeek Harness 插件：浏览器半边
//
// 侧栏加一个「.NET 技能」入口，主区域是该插件的管理页面（/dotnet-skills/，iframe）。
// 页面自己不做主题判断：这里把当前配色和 DSH 的设计 token 通过 postMessage 发进去，
// 页面据此渲染明暗两套样式，切换主题时再发一次。
window.__ModuleLoader__.load({
  id: '@hatsunemiku030/dsh-dotnet-skills',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement
    const PANEL = 'dotnet-skills'
    const SRC = '/dotnet-skills/'
    const BASE = '/dotnet-skills'
    // 输入框开关上的短标签；面板与侧栏用本地化的 LABEL
    const SWITCH_LABEL = '.NET 技能'
    // 页面用到的 DSH 设计 token，保证它跟应用其它区域同一套颜色
    const TOKENS = [
      '--dsw-alias-bg-base', '--dsw-alias-bg-layer-1', '--dsw-alias-bg-layer-2', '--dsw-alias-bg-overlay',
      '--dsw-alias-border-l1', '--dsw-alias-border-l2', '--dsw-alias-brand-primary',
      '--dsw-alias-label-primary', '--dsw-alias-label-secondary',
      '--dsw-alias-state-success-primary', '--dsw-alias-state-warn-primary',
      '--dsw-alias-state-error-primary', '--dsw-alias-state-idle-primary',
      '--dsw-specific-sidebar-fill',
    ]
    const LABEL = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language) ? '.NET 技能' : '.NET skills'

    // 侧栏图标：三层堆叠的“技能库”，与插件图标同一母题
    function StackIcon(props) {
      const size = (props && props.size) || 18
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
        h('path', { d: 'M12 2.6 21 7.3l-9 4.7L3 7.3Z', fill: 'currentColor' }),
        h('path', { d: 'M12 8.1 21 12.8l-9 4.7L3 12.8Z', fill: 'currentColor', opacity: 0.6 }),
        h('path', { d: 'M12 13.6 21 18.3l-9 4.7L3 18.3Z', fill: 'currentColor', opacity: 0.32 }))
    }

    function apply(ctx) {
      const frames = new Set()
      let theme = { scheme: 'dark', tokens: {} }

      const readTokens = () => {
        const tokens = {}
        try {
          const style = getComputedStyle(document.documentElement)
          for (const name of TOKENS) {
            const value = style.getPropertyValue(name).trim()
            if (value !== '') tokens[name] = value
          }
        } catch (err) {
          console.error('[dotnet-skills] 读取主题 token 失败', err)
        }
        return tokens
      }

      const post = (frame) => {
        const target = frame && frame.contentWindow
        if (!target) return
        try {
          target.postMessage({ type: 'dsh-theme', scheme: theme.scheme, tokens: theme.tokens }, location.origin)
        } catch (err) {
          console.error('[dotnet-skills] 主题同步失败', err)
        }
      }

      ctx.inject(['theme'], (c) => {
        const push = (snapshot) => {
          const scheme = snapshot && snapshot.active && snapshot.active.colorScheme
          theme = { scheme: scheme === 'light' ? 'light' : 'dark', tokens: readTokens() }
          frames.forEach(post)
        }
        push(c.theme.getTheme())
        c.on('theme/change', push)
      })

      function SkillsPanel() {
        const ref = React.useRef(null)
        React.useEffect(() => {
          const frame = ref.current
          if (frame) frames.add(frame)
          return () => { if (frame) frames.delete(frame) }
        }, [])
        return h('iframe', {
          ref,
          src: SRC,
          title: LABEL,
          allow: 'clipboard-write',
          onLoad: (event) => post(event.currentTarget),
          style: { width: '100%', height: '100%', border: 0, display: 'block', background: 'transparent' },
        })
      }

      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({ name: 'sidebar.panellist', id: PANEL, order: 7, label: () => LABEL }, StackIcon))
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL }, SkillsPanel))
      // 输入框里的开关已移交「Skills 管理」插件统一提供；这里不再注册。
    }

    function SkillsSwitch(props) {
      const sessionId = props && props.sessionId
      const [enabled, setEnabled] = React.useState(false)
      const [known, setKnown] = React.useState(false)
      const [busy, setBusy] = React.useState(false)

      React.useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId === '') return undefined
        let alive = true
        fetch(`${BASE}/api/session?sessionId=${encodeURIComponent(sessionId)}`, { headers: { accept: 'application/json' } })
          .then((response) => response.json())
          .then((value) => {
            if (!alive) return
            setEnabled(value.enabled === true)
            setKnown(true)
          })
          .catch(() => { if (alive) setKnown(true) })
        return () => { alive = false }
      }, [sessionId])

      const flip = () => {
        if (busy || typeof sessionId !== 'string' || sessionId === '') return
        setBusy(true)
        fetch(`${BASE}/api/session`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, enabled: !enabled }),
        })
          .then((response) => response.json())
          .then((value) => { if (value.ok === true) setEnabled(value.enabled === true) })
          .catch((error) => console.error('[dotnet-skills] 切换失败', error))
          .finally(() => setBusy(false))
      }

      const title = enabled
        ? '本次对话已启用 .NET 技能，点击关闭'
        : '只在本次对话启用 .NET 技能；其它对话不受影响'
      return h('button', {
        type: 'button',
        onClick: flip,
        disabled: busy || !known,
        title,
        'aria-label': title,
        'aria-pressed': enabled ? 'true' : 'false',
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 5,
          height: 24,
          padding: '0 8px',
          marginLeft: 4,
          border: `1px solid ${enabled ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'}`,
          borderRadius: 6,
          background: enabled ? 'var(--dsw-alias-brand-primary)' : 'transparent',
          color: enabled ? '#ffffff' : 'var(--dsw-alias-label-secondary)',
          fontSize: 12,
          lineHeight: 1,
          whiteSpace: 'nowrap',
          cursor: busy ? 'progress' : 'pointer',
          opacity: busy || !known ? 0.6 : 1,
        },
      },
        h('span', {
          style: {
            width: 6,
            height: 6,
            borderRadius: 3,
            background: enabled ? '#ffffff' : 'var(--dsw-alias-state-idle-primary)',
          },
        }),
        h('span', { text: SWITCH_LABEL }))
    }

    exports.isPlugin = true
    exports.inject = ['slots']
    exports.apply = apply
    return module.exports
  },
})
