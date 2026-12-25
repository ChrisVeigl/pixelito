// Language switch of the project pages; works like the one in help.html.
(function () {
  const root = document.documentElement;
  const params = new URLSearchParams(location.search);
  const requested = params.get('lang');
  const preferred = (navigator.language || 'en').toLowerCase().startsWith('de') ? 'de' : 'en';
  function setLanguage(lang) {
    root.lang = root.dataset.lang = lang;
    document.title = lang === 'de' ? root.dataset.titleDe : root.dataset.titleEn;
    // Links between the pages keep the chosen language.
    document.querySelectorAll('a[data-keep-lang]').forEach(link => { link.search = `?lang=${lang}`; });
  }
  setLanguage(requested === 'de' || requested === 'en' ? requested : preferred);
  document.querySelector('#langToggle').addEventListener('click', () => {
    setLanguage(root.dataset.lang === 'de' ? 'en' : 'de');
    params.set('lang', root.dataset.lang);
    try { history.replaceState(null, '', `${location.pathname}?${params}${location.hash}`); } catch (error) { /* file:// */ }
  });
})();
