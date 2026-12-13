(() => {
  const parentWindow = window.opener;
  window.opener = null;
  const origin = location.hash === '#portale-netlify'
    ? 'https://neacea-portale-personal-trainer.netlify.app' : 'https://pt.neacea.com';
  const fail = () => {
    document.querySelector('[role=status]').textContent = 'Sessione non disponibile. Riapri il calendario dal Portale PT.';
  };
  if (!parentWindow || window.top !== window) return fail();
  const channel = new MessageChannel();
  const timer = setTimeout(() => { channel.port1.close(); fail(); }, 12000);
  channel.port1.onmessage = async ({ data }) => {
    clearTimeout(timer);
    channel.port1.close();
    if (typeof data?.session !== 'string' || !data.session || !['admin','pt'].includes(data.mode)) return fail();

    try {
      const response = await fetch('/.netlify/functions/calendar-activity', {
        method: 'POST', headers: {'Content-Type':'application/json'}, redirect: 'error',
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({operation:'session', accessToken:data.session})
      });
      const result = await response.json();
      const expectedRole = data.mode === 'pt' ? 'pt' : 'owner';
      if (!response.ok || !result.success || !result.actor?.id || result.actor.role !== expectedRole) return fail();
      sessionStorage.setItem('neacea-calendar-audit-session', data.session);
      sessionStorage.setItem('neacea-private-read-session', data.session);
      location.replace('/?view=week&mode=' + data.mode + (data.mode === 'pt' ? '&pt=1' : ''));
     } catch {
      try {
        sessionStorage.removeItem('neacea-calendar-audit-session');
        sessionStorage.removeItem('neacea-private-read-session');
      } catch {}
      fail();
    }
  };
  parentWindow.postMessage('neacea-calendar-ready', origin, [channel.port2]);
})();
