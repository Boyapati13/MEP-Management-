const input = document.querySelector('input');
input.value = localStorage.getItem('companyOrigin') || '';
document.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const url = new URL(input.value);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' ||
        url.search || url.hash) throw new Error();
    await window.Capacitor.Plugins.Workspace.open({origin:url.origin});
    localStorage.setItem('companyOrigin',url.origin);
  } catch {
    document.querySelector('[role=alert]').textContent = 'Check the company HTTPS address and default browser.';
  }
});
