window.NeaceaHelp = {
  mount({ guides, current, topics = topic => [topic], issue = () => null }) {
    const make = (tag, value) => {
      const element = document.createElement(tag);
      if (value) element.textContent = value;
      return element;
    };

    const dialog = make('dialog');
    dialog.className = 'neacea-help';
    dialog.id = 'neacea-context-help';
    dialog.setAttribute('aria-labelledby', 'neacea-help-title');
    const header = make('header');
    const heading = make('h2');
    heading.id = 'neacea-help-title';
    const close = make('button', 'Chiudi');
    close.type = 'button';
    close.autofocus = true;
    header.append(heading, close);
    const content = make('div');
    content.className = 'neacea-help-content';
    const label = make('label', 'Sezione della guida');
    const picker = make('select');
    label.append(picker);
    const body = make('div');
    content.append(label, body);
    dialog.append(header, content);
    document.body.append(dialog);

    function render(topic) {
      const { title, steps, issues } = guides[topic];
      heading.textContent = `Aiuto · ${title}`;
      const list = make('ul');
      list.append(...steps.map(step => make('li', step)));
      body.replaceChildren(make('h3', 'Cosa puoi fare qui'), list);
      if (!issues?.length) return;
      body.append(make('h3', 'Avvisi e problemi comuni'));
      const activeIssue = issue(topic);
      for (const [message, meaning, action] of issues) {
        const detail = make('details');
        detail.open = message === activeIssue;
        detail.append(make('summary', message), make('h4', 'Cosa significa'), make('p', meaning),
          make('h4', 'Cosa puoi fare'), make('p', action));
        body.append(detail);
      }
    }

    let opener;
    close.addEventListener('click', () => dialog.close());
    picker.addEventListener('change', () => render(picker.value));
    dialog.addEventListener('close', () => {
      if (opener?.isConnected && opener.getClientRects().length) opener.focus();
    });
    document.addEventListener('click', event => {
      const button = event.target.closest?.('button[data-neacea-help]');
      if (!button || dialog.open) return;
      const topic = button.dataset.neaceaHelp || current();
      if (!Object.hasOwn(guides, topic)) return;
      opener = button;
      const choices = [...new Set([topic, ...topics(topic)])].filter(key => Object.hasOwn(guides, key));
      picker.replaceChildren(...choices.map(key => new Option(guides[key].title, key)));
      picker.value = topic;
      label.hidden = choices.length === 1;
      content.scrollTop = 0;
      render(topic);
      dialog.showModal();
    });
  },
};
