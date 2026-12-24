/* Blocking bootstrap: apply the saved appearance before the stylesheet paints.
   Default is dark; only an explicit 浅色/跟随系统 choice stored by 设置 overrides it. */
(function () {
  var saved = null;
  try { saved = localStorage.getItem('mijia.appearance.v1'); } catch (e) { saved = null; }
  var mode = saved === 'light' || saved === 'system' ? saved : 'dark';
  var theme = mode === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : mode;
  document.documentElement.dataset.appearance = mode;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  document.documentElement.style.backgroundColor = theme === 'dark' ? '#141719' : '#f6f8f7';
})();
