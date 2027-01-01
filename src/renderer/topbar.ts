// Kept free of top-level import/export so CommonJS tsc emits browser-safe vanilla JS.
(function () {
  interface TopbarThemeSummary {
    id: string;
    name: string;
    isActive: boolean;
  }

  interface TopbarShellApi {
    listThemes: () => Promise<TopbarThemeSummary[]>;
    resetTheme: () => Promise<unknown>;
    onThemeChanged: (callback: (activeThemeId: string) => void) => () => void;
    toggleThemePanel: () => Promise<boolean>;
  }

  const win = window as unknown as { douyinGlassShell?: TopbarShellApi };
  const api = win.douyinGlassShell;

  const pillEl = document.getElementById('topbar-theme-pill');
  const openPanelBtn = document.getElementById('btn-open-panel');
  const quickResetBtn = document.getElementById('btn-quick-reset');

  function setThemeLabel(label: string): void {
    if (pillEl) {
      pillEl.textContent = label;
    }
  }

  async function refreshActiveTheme(fallbackId?: string): Promise<void> {
    if (!api) return;
    try {
      const themes = await api.listThemes();
      const active =
        themes.find((item) => (fallbackId ? item.id === fallbackId : item.isActive)) ??
        themes.find((item) => item.isActive);
      if (active) {
        setThemeLabel(active.name || active.id);
      } else if (fallbackId) {
        setThemeLabel(fallbackId);
      }
    } catch {
      if (fallbackId) {
        setThemeLabel(fallbackId);
      }
    }
  }

  if (!api) {
    return;
  }

  openPanelBtn?.addEventListener('click', () => {
    void api.toggleThemePanel();
  });

  quickResetBtn?.addEventListener('click', () => {
    void api.resetTheme();
  });

  api.onThemeChanged((activeThemeId) => {
    void refreshActiveTheme(activeThemeId);
  });

  void refreshActiveTheme();
})();
