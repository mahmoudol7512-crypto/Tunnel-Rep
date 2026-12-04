(() => {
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
    button.textContent = 'Checking…';
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: input.value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showError(data.error || 'Sign-in failed');
        return;
      }
      window.location.replace('/');
    } catch (error) {
      showError('Cannot reach the panel: ' + error.message);
    } finally {
      button.disabled = false;
      button.textContent = label;
    }
  });
})();
