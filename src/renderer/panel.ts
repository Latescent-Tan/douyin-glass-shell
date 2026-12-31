// Kept free of top-level import/export so CommonJS tsc emits browser-safe vanilla JS.
(function () {
  type WindowMaterial = 'mica' | 'acrylic' | 'none';
  type BackgroundFit = 'cover' | 'contain' | 'center';
  type WindowControlAction = 'minimize' | 'maximize' | 'close';

  interface ThemeSummary {
    id: string;
    name: string;
    version: string;
    author: string;
    description: string;
    isValid: boolean;
    isActive: boolean;
    validationErrors: string[];
  }

  interface ThemeApplyResult {
    ok: boolean;
    activeThemeId: string;
    warnings: string[];
    blockedRules: string[];
    error?: string;
  }

  interface AppearanceSnapshot {
    activeThemeId: string;
    material: WindowMaterial;
    customBackgroundPath: string | null;
    backgroundFit: BackgroundFit;
    backgroundOpacity: number;
    blurPx: number;
    borderRadiusPx: number;
    accentColor: string;
    hasBackgroundImage: boolean;
    backgroundPreviewDataUrl: string | null;
    backgroundImageName: string | null;
    appearanceEnabled: boolean;
  }

  interface AppearancePatch {
    material?: WindowMaterial;
    backgroundFit?: BackgroundFit;
    backgroundOpacity?: number;
    blurPx?: number;
    borderRadiusPx?: number;
    accentColor?: string;
  }

  interface AppearanceActionResult {
    ok: boolean;
    cancelled?: boolean;
    error?: string;
    config?: AppearanceSnapshot;
    snapshot?: AppearanceSnapshot;
  }

  interface DySkinApi {
    listThemes: () => Promise<ThemeSummary[]>;
    applyTheme: (themeId: string) => Promise<ThemeApplyResult>;
    resetTheme: () => Promise<ThemeApplyResult>;
    onThemeChanged: (callback: (activeThemeId: string) => void) => () => void;
    toggleThemePanel: () => Promise<boolean>;
    getAppearance: () => Promise<AppearanceSnapshot | null>;
    updateAppearance: (patch: AppearancePatch) => Promise<AppearanceActionResult>;
    pickBackgroundImage: () => Promise<AppearanceActionResult>;
    clearBackgroundImage: () => Promise<AppearanceActionResult>;
    resetAppearance: () => Promise<AppearanceActionResult>;
    onAppearanceChanged: (callback: (snapshot: AppearanceSnapshot) => void) => () => void;
    setWindowMaterial: (material: WindowMaterial) => Promise<boolean>;
    controlWindow: (action: WindowControlAction) => Promise<boolean>;
  }

  const THROTTLE_MS = 50;

  const win = window as unknown as {
    dySkinApi?: DySkinApi;
    douyinGlassShell?: DySkinApi;
  };
  const api = win.dySkinApi ?? win.douyinGlassShell;

  const listEl = document.getElementById('theme-list');
  const activeThemePillEl = document.getElementById('active-theme-pill');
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
  const accentDotButtons = document.querySelectorAll<HTMLButtonElement>('[data-accent]');

  let pendingPatch: AppearancePatch = {};
  let lastDispatchAt = 0;
  let throttleTimer: number | null = null;
  let isInteracting = false;

  function setStatus(message: string): void {
    if (statusEl) {
      statusEl.textContent = message;
    }
  }

  function resolveSnapshot(result: AppearanceActionResult): AppearanceSnapshot | undefined {
    return result.config ?? result.snapshot;
  }

  function syncAccentVisuals(hex: string): void {
    const normalized = hex.toLowerCase();
    document.documentElement.style.setProperty('--panel-accent', normalized);
    if (accentValEl) {
      accentValEl.textContent = normalized;
    }
    if (accentInput && accentInput.value.toLowerCase() !== normalized) {
      accentInput.value = normalized;
    }
    for (const dot of accentDotButtons) {
      dot.classList.toggle('active', (dot.dataset.accent || '').toLowerCase() === normalized);
    }
  }

  function syncAppearanceControls(snapshot: AppearanceSnapshot): void {
    if (activeThemePillEl) {
      activeThemePillEl.textContent = snapshot.activeThemeId || 'default';
    }

    if (bgPreviewEl && bgPreviewLabelEl) {
      if (snapshot.hasBackgroundImage && snapshot.backgroundPreviewDataUrl) {
        bgPreviewEl.classList.remove('empty');
        bgPreviewEl.classList.add('has-image');
        bgPreviewEl.style.backgroundImage = `url("${snapshot.backgroundPreviewDataUrl}")`;
        bgPreviewEl.style.backgroundSize =
          snapshot.backgroundFit === 'center' ? 'auto' : snapshot.backgroundFit;
        bgPreviewLabelEl.textContent =
          snapshot.backgroundImageName || snapshot.customBackgroundPath || '自定义背景照片';
      } else {
        bgPreviewEl.classList.remove('has-image');
        bgPreviewEl.classList.add('empty');
        bgPreviewEl.style.backgroundImage = '';
        bgPreviewLabelEl.textContent = '点击下方按钮选择本地照片';
      }
    }

    if (clearBgBtn) {
      clearBgBtn.disabled = !snapshot.hasBackgroundImage;
    }

    for (const btn of bgSizeButtons) {
      btn.classList.toggle('active', btn.dataset.bgSize === snapshot.backgroundFit);
    }

    for (const btn of materialButtons) {
      btn.classList.toggle('active', btn.dataset.material === snapshot.material);
    }

    if (!isInteracting) {
      const opacityPercent = Math.round(snapshot.backgroundOpacity * 100);
      if (opacitySlider) opacitySlider.value = String(opacityPercent);
      if (opacityValEl) opacityValEl.textContent = `${opacityPercent}%`;

      if (blurSlider) blurSlider.value = String(snapshot.blurPx);
      if (blurValEl) blurValEl.textContent = `${snapshot.blurPx}px`;

      if (radiusSlider) radiusSlider.value = String(snapshot.borderRadiusPx);
      if (radiusValEl) radiusValEl.textContent = `${snapshot.borderRadiusPx}px`;

      syncAccentVisuals(snapshot.accentColor);
    } else {
      document.documentElement.style.setProperty('--panel-accent', snapshot.accentColor);
    }
  }

  async function flushAppearancePatch(): Promise<void> {
    if (!api) return;
    if (throttleTimer !== null) {
      window.clearTimeout(throttleTimer);
      throttleTimer = null;
    }
    const keys = Object.keys(pendingPatch);
    if (keys.length === 0) return;

    const toSend = pendingPatch;
    pendingPatch = {};
    lastDispatchAt = Date.now();

    const res = await api.updateAppearance(toSend);
    if (!res.ok) {
      setStatus(res.error || '实时更新外观失败');
    }
  }

  // Leading + trailing 50ms throttle so slider drags stay smooth and always commit the final value.
  function scheduleAppearanceUpdate(patch: AppearancePatch): void {
    if (!api) return;
    pendingPatch = { ...pendingPatch, ...patch };
    const elapsed = Date.now() - lastDispatchAt;
    if (elapsed >= THROTTLE_MS && throttleTimer === null) {
      void flushAppearancePatch();
      return;
    }
    if (throttleTimer === null) {
      throttleTimer = window.setTimeout(() => {
        void flushAppearancePatch();
      }, Math.max(10, THROTTLE_MS - elapsed));
    }
  }

  async function renderThemes(): Promise<void> {
    if (!api || !listEl) {
      setStatus('未检测到 window.dySkinApi 安全接口');
      return;
    }

    const themes = await api.listThemes();
    listEl.innerHTML = '';

    for (const theme of themes) {
      if (theme.isActive && activeThemePillEl) {
        activeThemePillEl.textContent = theme.id;
      }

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
        setStatus(`正在热切换至 ${theme.name}...`);
        const res = await api.applyTheme(theme.id);
        if (res.ok) {
          const warnSuffix =
            res.blockedRules.length > 0 ? `（已拦截 ${res.blockedRules.length} 条危险规则）` : '';
          setStatus(`已切换至 ${theme.name}${warnSuffix}`);
        } else {
          setStatus(res.error || '切换皮肤失败');
        }
        await renderThemes();
      });

      listEl.appendChild(card);
    }
  }

  function bindInteractiveControl(
    el: HTMLElement | null,
    onUpdate: () => void,
    onEnd?: () => void,
  ): void {
    if (!el) return;
    const stopInteraction = () => {
      isInteracting = false;
      void flushAppearancePatch();
      onEnd?.();
    };
    el.addEventListener('pointerdown', () => {
      isInteracting = true;
    });
    el.addEventListener('pointerup', stopInteraction);
    el.addEventListener('pointercancel', stopInteraction);
    el.addEventListener('blur', stopInteraction);
    el.addEventListener('input', onUpdate);
  }

  if (api) {
    api.onThemeChanged((activeThemeId) => {
      if (activeThemePillEl) {
        activeThemePillEl.textContent = activeThemeId;
      }
      void renderThemes();
    });

    api.onAppearanceChanged((snapshot) => {
      syncAppearanceControls(snapshot);
    });

    pickBgBtn?.addEventListener('click', async () => {
      setStatus('正在选择本地照片...');
      const res = await api.pickBackgroundImage();
      if (res.cancelled) {
        setStatus('已取消选择');
        return;
      }
      const snapshot = resolveSnapshot(res);
      if (res.ok && snapshot) {
        syncAppearanceControls(snapshot);
        setStatus('已应用自定义背景照片');
      } else {
        setStatus(res.error || '导入背景照片失败');
      }
    });

    clearBgBtn?.addEventListener('click', async () => {
      const res = await api.clearBackgroundImage();
      const snapshot = resolveSnapshot(res);
      if (res.ok && snapshot) {
        syncAppearanceControls(snapshot);
        setStatus('已清除自定义背景');
      } else {
        setStatus(res.error || '清除背景失败');
      }
    });

    for (const btn of bgSizeButtons) {
      btn.addEventListener('click', async () => {
        const fit = btn.dataset.bgSize as BackgroundFit | undefined;
        if (!fit) return;
        const res = await api.updateAppearance({ backgroundFit: fit });
        const snapshot = resolveSnapshot(res);
        if (res.ok && snapshot) {
          syncAppearanceControls(snapshot);
          setStatus(`背景缩放模式：${btn.textContent}`);
        } else {
          setStatus(res.error || '更新缩放模式失败');
        }
      });
    }

    bindInteractiveControl(opacitySlider, () => {
      if (!opacitySlider) return;
      const val = Number(opacitySlider.value);
      if (opacityValEl) opacityValEl.textContent = `${val}%`;
      scheduleAppearanceUpdate({ backgroundOpacity: val / 100 });
    });

    bindInteractiveControl(blurSlider, () => {
      if (!blurSlider) return;
      const val = Number(blurSlider.value);
      if (blurValEl) blurValEl.textContent = `${val}px`;
      scheduleAppearanceUpdate({ blurPx: val });
    });

    bindInteractiveControl(radiusSlider, () => {
      if (!radiusSlider) return;
      const val = Number(radiusSlider.value);
      if (radiusValEl) radiusValEl.textContent = `${val}px`;
      scheduleAppearanceUpdate({ borderRadiusPx: val });
    });

    bindInteractiveControl(accentInput, () => {
      if (!accentInput) return;
      const hex = accentInput.value.toLowerCase();
      syncAccentVisuals(hex);
      scheduleAppearanceUpdate({ accentColor: hex });
    });

    for (const dot of accentDotButtons) {
      dot.addEventListener('click', async () => {
        const hex = (dot.dataset.accent || '').toLowerCase();
        if (!hex) return;
        isInteracting = false;
        syncAccentVisuals(hex);
        const res = await api.updateAppearance({ accentColor: hex });
        const snapshot = resolveSnapshot(res);
        if (res.ok && snapshot) {
          syncAppearanceControls(snapshot);
          setStatus(`强调色已切换为 ${hex}`);
        } else {
          setStatus(res.error || '更新强调色失败');
        }
      });
    }

    for (const btn of materialButtons) {
      btn.addEventListener('click', async () => {
        const material = btn.dataset.material as WindowMaterial | undefined;
        if (!material) return;
        const ok = await api.setWindowMaterial(material);
        if (ok) {
          for (const item of materialButtons) {
            item.classList.toggle('active', item.dataset.material === material);
          }
          setStatus(`已切换窗口材质为 ${btn.textContent}`);
        } else {
          setStatus('当前系统不支持该窗口材质');
        }
      });
    }

    resetAppearanceBtn?.addEventListener('click', async () => {
      isInteracting = false;
      pendingPatch = {};
      const res = await api.resetAppearance();
      const snapshot = resolveSnapshot(res);
      if (res.ok && snapshot) {
        syncAppearanceControls(snapshot);
        setStatus('已重置外观参数与背景图');
      } else {
        setStatus(res.error || '重置外观失败');
      }
    });

    resetBtn?.addEventListener('click', async () => {
      isInteracting = false;
      pendingPatch = {};
      const res = await api.resetTheme();
      setStatus(res.ok ? '已一键恢复默认主题（Ctrl+Shift+R）' : res.error || '恢复默认失败');
      await renderThemes();
    });

    minBtn?.addEventListener('click', () => {
      void api.controlWindow('minimize');
    });

    maxBtn?.addEventListener('click', () => {
      void api.controlWindow('maximize');
    });

    hideBtn?.addEventListener('click', () => {
      void api.toggleThemePanel();
    });

    void renderThemes();
    void api.getAppearance().then((snapshot) => {
      if (snapshot) {
        syncAppearanceControls(snapshot);
      }
    });
  } else {
    setStatus('未检测到 window.dySkinApi');
  }
})();
