(() => {
  const t = window.t;
  const form = document.getElementById('login-form');
  const input = document.getElementById('password');
  const button = document.getElementById('login-button');
  const errorBox = document.getElementById('login-error');

  function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.add('show');
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.classList.remove('show');
    button.disabled = true;
    const label = button.textContent;
    button.textContent = t('js.loginChecking');
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: input.value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showError(data.error || t('js.loginFailed'));
        return;
      }
      window.location.replace('/');
    } catch (error) {
      showError(t('js.loginUnreachable', { message: error.message }));
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });

  if (window.TW_I18N) {
    window.TW_I18N.onChange(() => {
      if (!button.disabled) button.textContent = t('login.submit');
    });
  }
})();
