(function () {
  try {
    var lang = localStorage.getItem('tw_lang');
    if (lang !== 'en' && lang !== 'fa') lang = 'fa';
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
  } catch (error) {
    document.documentElement.lang = 'fa';
    document.documentElement.dir = 'rtl';
  }
})();
