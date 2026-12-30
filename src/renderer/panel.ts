// Kept free of top-level import/export so CommonJS tsc emits browser-safe JS without `exports`.
(function () {
  interface ThemeItem {
    id: string;
    name: string;
    version: string;
    author: string;
    description: string;
    isValid: boolean;
    isActive: boolean;
    validationErrors: string[];
  }

  interface ApplyResult {
    ok: boolean;
    activeThemeId: string;
    warnings: string[];
    blockedRules: string[];
    error?: string;
  }

  interface GlassShellApi {
    listThemes: () => Promise<ThemeItem[]>;
    applyTheme: (themeId: string) => Promise<ApplyResult>;
    resetTheme: () => Promise<ApplyResult>;
    onThemeChanged: (callback: (activeThemeId: string) => void) => () => void;
    toggleThemePanel: () => Promise<boolean>;
    windowControls: {
      minimize: () => Promise<boolean>;
      toggleMaximize: () => Promise<boolean>;
      close: () => Promise<boolean>;
      setMaterial: (material: 'mica' | 'acrylic' | 'none') => Promise<boolean>;
    };
  }

  const api = (window as unknown as { douyinGlassShell?: GlassShellApi }).douyinGlassShell;
  const listEl = document.getElementById('theme-list');
  const statusEl = document.getElementById('status-text');
  const resetBtn = document.getElementById('btn-reset');
  const minBtn = document.getElementById('btn-min');
  const maxBtn = document.getElementById('btn-max');
  const hideBtn = document.getElementById('btn-hide-panel');

  function setStatus(message: string): void {
    if (statusEl) {
      statusEl.textContent = message;
    }
  }

  async function renderThemes(): Promise<void> {
    if (!api || !listEl) {
      setStatus('未检测到预加载安全接口');
      return;
    }

    const themes = await api.listThemes();
    listEl.innerHTML = '';

    for (const theme of themes) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = theme.isActive ? 'theme-card active' : 'theme-card';
      card.disabled = !theme.isValid;

      const top = document.createElement('div');
      top.className = 'theme-card-top';

      const name = document.createElement('span');
      name.className = 'theme-name';
      name.textContent = theme.name;
      top.appendChild(name);

      if (theme.isActive) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = '使用中';
        top.appendChild(badge);
      } else if (!theme.isValid) {
        const badge = document.createElement('span');
        badge.className = 'badge invalid';
        badge.textContent = '校验失败';
        top.appendChild(badge);
      }

      const meta = document.createElement('div');
      meta.className = 'theme-meta';
      meta.textContent = `${theme.id} · v${theme.version} · ${theme.author}`;

      const desc = document.createElement('div');
      desc.className = 'theme-desc';
      desc.textContent = theme.isValid
        ? theme.description
        : theme.validationErrors.join('；');

      card.appendChild(top);
      card.appendChild(meta);
      card.appendChild(desc);

      card.addEventListener('click', async () => {
        setStatus(`正在切换 ${theme.name}...`);
        const res = await api.applyTheme(theme.id);
        if (res.ok) {
          const warnSuffix =
            res.blockedRules.length > 0 ? `（已拦截 ${res.blockedRules.length} 条危险规则）` : '';
          setStatus(`已切换至 ${theme.name}${warnSuffix}`);
        } else {
          setStatus(res.error || '切换失败');
        }
        await renderThemes();
      });

      listEl.appendChild(card);
    }
  }

  if (api) {
    api.onThemeChanged(() => {
      void renderThemes();
    });

    resetBtn?.addEventListener('click', async () => {
      const res = await api.resetTheme();
      setStatus(res.ok ? '已一键还原默认主题' : res.error || '还原失败');
      await renderThemes();
    });

    minBtn?.addEventListener('click', () => {
      void api.windowControls.minimize();
    });

    maxBtn?.addEventListener('click', () => {
      void api.windowControls.toggleMaximize();
    });

    hideBtn?.addEventListener('click', () => {
      void api.toggleThemePanel();
    });

    const materialButtons = document.querySelectorAll<HTMLButtonElement>('[data-material]');
    for (const btn of materialButtons) {
      btn.addEventListener('click', async () => {
        const material = btn.dataset.material as 'mica' | 'acrylic' | 'none' | undefined;
        if (!material) return;
        const ok = await api.windowControls.setMaterial(material);
        setStatus(ok ? `已切换窗口材质为 ${material}` : '当前系统不支持该材质');
      });
    }

    void renderThemes();
  } else {
    setStatus('未检测到 window.douyinGlassShell');
  }
})();
