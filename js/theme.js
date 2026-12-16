// 在样式表前确定主题，避免刷新时先闪过另一套配色。
(function () {
  'use strict';
  const key = 'runpod_theme_v1';
  const root = document.documentElement;
  let theme;
  try {
    theme = localStorage.getItem(key);
  } catch { /* 禁用本地存储时仍可切换当前页面 */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  root.dataset.bsTheme = theme;

  window.ThemeToggle = {
    data() { return { theme: root.dataset.bsTheme }; },
    computed: {
      label() { return this.theme === 'light' ? '切换到黑夜主题' : '切换到白天主题'; }
    },
    methods: {
      toggle() {
        this.theme = this.theme === 'light' ? 'dark' : 'light';
        root.dataset.bsTheme = this.theme;
        try { localStorage.setItem(key, this.theme); } catch { /* 仅当前页面生效 */ }
      }
    },
    template: `
      <button type="button" class="btn btn-outline-secondary btn-sm rp-theme-toggle"
              :aria-label="label" :title="label" @click="toggle">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
             stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path v-if="theme === 'light'" d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z"/>
          <g v-else>
            <circle cx="12" cy="12" r="4"/>
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>
          </g>
        </svg>
      </button>`
  };
})();
