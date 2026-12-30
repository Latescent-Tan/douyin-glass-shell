// Kept free of top-level import/export so CommonJS tsc emits browser-safe JS without CommonJS wrapper.
(function () {
  type WindowMaterial = 'mica' | 'acrylic' | 'none';
  type BackgroundSizeMode = 'cover' | 'contain' | 'center';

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

  interface AppearanceSnapshot {
    activeThemeId: string;
    backgroundImagePath: string | null;
    backgroundImageName: string | null;
    backgroundSize: BackgroundSizeMode;
    bgOpacity: number;
    blurPx: number;
    radiusPx: number;
    accentColor: string;
    windowMaterial: WindowMaterial;
    appearanceEnabled: boolean;
    hasBackgroundImage: boolean;
    backgroundPreviewDataUrl: string | null;
  }

  interface AppearancePatch {
    backgroundSize?: BackgroundSizeMode;
    bgOpacity?: number;
    blurPx?: number;
    radiusPx?: number;
    accentColor?: string;
    windowMaterial?: WindowMaterial;
  }

  interface AppearanceActionResult {
    ok: boolean;
    cancelled?: boolean;
    error?: string;
    snapshot?: AppearanceSnapshot;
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
      setMaterial: (material: WindowMaterial) => Promise<boolean>;
    };
    appearance: {
      get: () => Promise<AppearanceSnapshot | null>;
      update: (patch: AppearancePatch) => Promise<AppearanceActionResult>;
      pickImage: () => Promise<AppearanceActionResult>;
      clearImage: () => Promise<AppearanceActionResult>;
      reset: () => Promise<AppearanceActionResult>;
      onChanged: (callback: (snapshot: AppearanceSnapshot) => void) => () => void;
    };
  }

  const api = (window as unknown as { douyinGlassShell?: GlassShellApi }).douyinGlassShell;

  const listEl = document.getElementById('theme-list');
  const statusEl = document.getElementById('status-text');
  const resetBtn = document.getElementById('btn-reset');
  const resetAppearanceBtn = document.getElementById('btn-reset-appearance');
  const minBtn = document.getElementById('btn-min');
  const maxBtn = document.getElementById('btn-max');
  const hideBtn = document.getElementById('btn-hide-panel');

  const bgPreviewEl = document.getElementById('bg-preview');
  const bgPreviewLabelEl = document.getElementById('bg-preview-label');
  const pickBgBtn = document.getElementById('btn-pick-bg') as HTMLButtonElement | null;
  const clearBgBtn = document.getElementById('btn-clear-bg') as HTMLButtonElement | null;

  const opacitySlider = document.getElementById('slider-opacity') as HTMLInputElement | null;
  const blurSlider = document.getElementById('slider-blur') as HTMLInputElement | null;
  const radiusSlider = document.getElementById('slider-radius') as HTMLInputElement | null;
  const accentInput = document.getElementById('input-accent') as HTMLInputElement | null;

  const opacityValEl = document.getElementById('val-opacity');
  const blurValEl = document.getElementById('val-blur');
  const radiusValEl = document.getElementById('val-radius');
  const accentValEl = document.getElementById('val-accent');

  const bgSizeButtons = document.querySelectorAll<HTMLButtonElement>('[data-bg-size]');
  const materialButtons = document.querySelectorAll<HTMLButtonElement>('[data-material]');

  let pendingPatch: AppearancePatch = {};
  let flushTimer: number | null = null;
  let isInteracting = false;

  function setStatus(message: string): void {
    if (statusEl) {
      statusEl.textContent = message;
    }
  }

  function applyPanelAccent(hex: string): void {
    document.documentElement.style.setProperty('--panel-accent', hex);
  }

  function syncAppearanceControls(snapshot: AppearanceSnapshot): void {
    if (bgPreviewEl && bgPreviewLabelEl) {
      if (snapshot.hasBackgroundImage && snapshot.backgroundPreviewDataUrl) {
        bgPreviewEl.classList.remove('empty');
        bgPreviewEl.classList.add('has-image');
        bgPreviewEl.style.backgroundImage = `url("${snapshot.backgroundPreviewDataUrl}")`;
        bgPreviewEl.style.backgroundSize =
          snapshot.backgroundSize === 'center' ? 'auto' : snapshot.backgroundSize;
        bgPreviewLabelEl.textContent = snapshot.backgroundImageName || '自定义背景图';
      } else {
        bgPreviewEl.classList.remove('has-image');
        bgPreviewEl.classList.add('empty');
        bgPreviewEl.style.backgroundImage = '';
        bgPreviewLabelEl.textContent = '未设置自定义背景图';
      }
    }

    if (clearBgBtn) {
      clearBgBtn.disabled = !snapshot.hasBackgroundImage;
    }

    for (const btn of bgSizeButtons) {
      btn.classList.toggle('active', btn.dataset.bgSize === snapshot.backgroundSize);
    }

    for (const btn of materialButtons) {
      btn.classList.toggle('active', btn.dataset.material === snapshot.windowMaterial);
    }

    if (!isInteracting) {
      const opacityPercent = Math.round(snapshot.bgOpacity * 100);
      if (opacitySlider) opacitySlider.value = String(opacityPercent);
      if (opacityValEl) opacityValEl.textContent = `${opacityPercent}%`;

      if (blurSlider) blurSlider.value = String(snapshot.blurPx);
      if (blurValEl) blurValEl.textContent = `${snapshot.blurPx}px`;

      if (radiusSlider) radiusSlider.value = String(snapshot.radiusPx);
      if (radiusValEl) radiusValEl.textContent = `${snapshot.radiusPx}px`;

      if (accentInput) accentInput.value = snapshot.accentColor;
      if (accentValEl) accentValEl.textContent = snapshot.accentColor;
    }

    applyPanelAccent(snapshot.accentColor);
  }

  function scheduleAppearanceUpdate(patch: AppearancePatch): void {
    if (!api) return;
    pendingPatch = { ...pendingPatch, ...patch };
    if (flushTimer !== null) {
      return;
    }
    flushTimer = window.setTimeout(async () => {
      flushTimer = null;
      const toSend = pendingPatch;
      pendingPatch = {};
      const res = await api.appearance.update(toSend);
      if (!res.ok) {
        setStatus(res.error || '更新外观失败');
      }
    }, 32);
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
      desc.textContent = theme.isValid ? theme.description : theme.validationErrors.join('；');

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

  function bindRange(
    el: HTMLInputElement | null,
    onInput: (num: number) => void,
  ): void {
    if (!el) return;
    el.addEventListener('pointerdown', () => {
      isInteracting = true;
    });
    el.addEventListener('pointerup', () => {
      isInteracting = false;
    });
    el.addEventListener('blur', () => {
      isInteracting = false;
    });
    el.addEventListener('input', () => {
      onInput(Number(el.value));
    });
  }

  if (api) {
    api.onThemeChanged(() => {
      void renderThemes();
    });

    api.appearance.onChanged((snapshot) => {
      syncAppearanceControls(snapshot);
    });

    pickBgBtn?.addEventListener('click', async () => {
      setStatus('正在选择本地背景图片...');
      const res = await api.appearance.pickImage();
      if (res.cancelled) {
        setStatus('已取消选择');
        return;
      }
      if (res.ok && res.snapshot) {
        syncAppearanceControls(res.snapshot);
        setStatus('已应用自定义背景图');
      } else {
        setStatus(res.error || '导入图片失败');
      }
    });

    clearBgBtn?.addEventListener('click', async () => {
      const res = await api.appearance.clearImage();
      if (res.ok && res.snapshot) {
        syncAppearanceControls(res.snapshot);
        setStatus('已清除自定义背景图');
      } else {
        setStatus(res.error || '清除背景失败');
      }
    });

    for (const btn of bgSizeButtons) {
      btn.addEventListener('click', async () => {
        const size = btn.dataset.bgSize as BackgroundSizeMode | undefined;
        if (!size) return;
        const res = await api.appearance.update({ backgroundSize: size });
        if (res.ok && res.snapshot) {
          syncAppearanceControls(res.snapshot);
          setStatus(`背景缩放模式：${btn.textContent}`);
        } else {
          setStatus(res.error || '更新缩放模式失败');
        }
      });
    }

    bindRange(opacitySlider, (val) => {
      if (opacityValEl) opacityValEl.textContent = `${val}%`;
      scheduleAppearanceUpdate({ bgOpacity: val / 100 });
    });

    bindRange(blurSlider, (val) => {
      if (blurValEl) blurValEl.textContent = `${val}px`;
      scheduleAppearanceUpdate({ blurPx: val });
    });

    bindRange(radiusSlider, (val) => {
      if (radiusValEl) radiusValEl.textContent = `${val}px`;
      scheduleAppearanceUpdate({ radiusPx: val });
    });

    accentInput?.addEventListener('pointerdown', () => {
      isInteracting = true;
    });
    accentInput?.addEventListener('pointerup', () => {
      isInteracting = false;
    });
    accentInput?.addEventListener('blur', () => {
      isInteracting = false;
    });
    accentInput?.addEventListener('input', () => {
      const hex = accentInput.value.toLowerCase();
      if (accentValEl) accentValEl.textContent = hex;
      applyPanelAccent(hex);
      scheduleAppearanceUpdate({ accentColor: hex });
    });

    for (const btn of materialButtons) {
      btn.addEventListener('click', async () => {
        const material = btn.dataset.material as WindowMaterial | undefined;
        if (!material) return;
        const res = await api.appearance.update({ windowMaterial: material });
        if (res.ok && res.snapshot) {
          syncAppearanceControls(res.snapshot);
          setStatus(`已切换窗口材质为 ${material}`);
        } else {
          setStatus('当前系统不支持该材质');
        }
      });
    }

    resetAppearanceBtn?.addEventListener('click', async () => {
      isInteracting = false;
      const res = await api.appearance.reset();
      if (res.ok && res.snapshot) {
        syncAppearanceControls(res.snapshot);
        setStatus('已重置外观参数并清除背景图');
      } else {
        setStatus(res.error || '重置外观失败');
      }
    });

    resetBtn?.addEventListener('click', async () => {
      isInteracting = false;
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

    void renderThemes();
    void api.appearance.get().then((snapshot) => {
      if (snapshot) {
        syncAppearanceControls(snapshot);
      }
    });
  } else {
    setStatus('未检测到 window.douyinGlassShell');
  }
})();
