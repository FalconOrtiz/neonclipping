(function () {
  const filters = [
    ['all', 'All platforms'], ['GTA', 'GTA'],
    ['Streams', 'Streams'], ['gaming', 'Gaming'],
  ];
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };

  function affiliateLink(platform, label) {
    const link = element('a', 'campaign-join', label + ' ↗');
    link.href = platform.referral_url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer sponsored';
    link.setAttribute('aria-label', link.textContent + ' · ' + platform.name + ' (opens in new tab)');
    const countClick = () => fetch('/campaigns/open', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: platform.id }), keepalive: true,
    }).catch(() => {});
    link.addEventListener('click', countClick);
    link.addEventListener('auxclick', event => { if (event.button === 1) countClick(); });
    return link;
  }

  function cardFor(platform) {
    const card = element('article', 'campaign-card');
    const mark = element('span', 'campaign-mark', platform.name[0]);
    mark.setAttribute('aria-hidden', 'true');
    const heading = element('header', 'campaign-card-title');
    heading.append(mark, element('h3', '', platform.name));
    const tags = element('div', 'campaign-tags');
    platform.good_for.forEach(tag => tags.append(element('span', '', tag)));

    const details = element('dl', 'campaign-details');
    const facts = [
      ['Pays', platform.pays], ['India payout', platform.india ? 'Available' : 'Unconfirmed'],
      ['Method', platform.payout], ['Minimum', platform.min_payout],
    ];
    for (const [label, value] of facts) {
      if (value) details.append(element('dt', '', label), element('dd', '', value));
    }
    const footer = element('footer', 'campaign-card-footer');
    footer.append(element('span', 'campaign-disclosure', 'Affiliate link'));
    footer.append(affiliateLink(platform, platform.action || 'Join'));
    card.append(heading, tags, details);
    if (platform.note) card.append(element('small', 'campaign-note', platform.note));
    card.append(footer);
    return card;
  }

  const usd = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: 0,
  });
  const wholeUsd = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: 0,
  });

  function dealCard(deal) {
    const card = element('article', 'campaign-deal');
    const poster = element('div', 'campaign-poster');
    const img = element('img');
    img.src = deal.poster;
    img.alt = '';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    poster.append(img);

    const body = element('div', 'campaign-deal-body');
    const amount = element('div', 'campaign-money');
    const pool = deal.kind === 'pool';
    let price = pool ? wholeUsd.format(deal.amount) : usd.format(deal.amount);
    if (deal.variable) price = 'Up to ' + price;
    else if (!pool && deal.minimum < deal.amount) price = usd.format(deal.minimum) + '–' + price;
    amount.append(element('strong', '', price),
      element('span', '', pool ? 'total prize pool' : 'per 1,000 eligible views'));
    body.append(amount, element('h4', '', deal.title));
    const facts = [deal.organizer];
    if (pool && deal.shared_by_views) facts.push('Shared by views');
    else if (deal.budget) facts.push(wholeUsd.format(deal.budget) + ' total budget');
    body.append(element('p', '', facts.filter(Boolean).join(' · ')));
    const copy = element('button', 'mini-btn campaign-copy', 'Copy campaign name');
    copy.type = 'button';
    copy.setAttribute('aria-label', 'Copy campaign name · ' + deal.title);
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(deal.title);
        copy.textContent = 'Copied';
      } catch {
        copy.textContent = 'Copy unavailable';
      }
    };
    const actions = element('div', 'campaign-deal-actions');
    actions.append(copy, element('span', 'campaign-deal-status', 'Accepting clips'));
    body.append(actions);
    card.append(poster, body);
    return card;
  }

  const dialog = element('dialog', 'campaign-dialog');
  dialog.id = 'campaign-dialog';
  dialog.setAttribute('aria-labelledby', 'campaign-title');
  dialog.innerHTML = `<header class="campaign-header">
    <div><h2 id="campaign-title">Campaigns</h2>
      <p>Find a clipping brief and earn on eligible posts.</p>
      <p class="campaign-disclosure" hidden>NeonClipping may earn a commission through links marked Affiliate link.</p>
    </div>
    <button type="button" class="mini-btn" data-campaign-close autofocus>Close</button>
  </header>
  <section class="campaign-featured" aria-labelledby="campaign-featured-title" hidden>
    <div class="campaign-featured-header">
      <div><h3 id="campaign-featured-title">Featured payouts</h3>
        <p>Open clipping campaigns on Content Rewards</p>
      </div>
      <div class="campaign-featured-action"><span class="campaign-disclosure">Affiliate link</span></div>
    </div>
    <div class="campaign-deal-grid"></div>
    <p class="campaign-deal-note" role="status"></p>
  </section>
  <section class="campaign-featured" id="vyro-section" aria-labelledby="vyro-title" hidden>
    <div class="campaign-featured-header">
      <div><h3 id="vyro-title">Vyro campaigns</h3>
        <p>Open clipping campaigns on Vyro · pay per 1M verified views</p>
      </div>
      <div class="campaign-featured-action"><button type="button" class="mini-btn" id="vyro-login-btn">Login Vyro</button></div>
    </div>
    <div class="campaign-deal-grid"></div>
    <p class="campaign-deal-note" role="status"></p>
  </section>
  <section class="campaign-featured" id="clipeamos-section" aria-labelledby="clipeamos-title" hidden>
    <div class="campaign-featured-header">
      <div><h3 id="clipeamos-title">Clipeamos campaigns</h3>
        <p>Your Spanish clipping campaigns · pay per 1,000 views</p>
      </div>
    </div>
    <form id="clipeamos-upload" class="campaign-upload-form" hidden>
      <label>Campaign
        <select id="clipeamos-campaign" name="campaign"></select>
      </label>
      <label>Clip links (one per line — publish the clip first, then paste its TikTok / Instagram / YouTube link)
        <textarea id="clipeamos-links" rows="3" placeholder="https://www.tiktok.com/@you/video/…"></textarea>
      </label>
      <label>Title (optional)
        <input id="clipeamos-title" type="text" maxlength="120" />
      </label>
      <button type="submit" class="mini-btn" id="clipeamos-upload-btn">Send clip to Clipeamos</button>
      <span class="campaign-disclosure" id="clipeamos-upload-status" role="status"></span>
    </form>
    <div class="campaign-deal-grid"></div>
    <p class="campaign-deal-note" role="status"></p>
  </section>
  <h3 class="campaign-directory-title">Partner platforms</h3>
  <div class="campaign-filters" role="group" aria-label="Campaign filters"></div>
  <div class="campaign-feedback" role="status"></div>
  <div class="campaign-grid"></div>`;
  document.body.append(dialog);

  const chips = dialog.querySelector('.campaign-filters');
  const feedback = dialog.querySelector('.campaign-feedback');
  const grid = dialog.querySelector('.campaign-grid');
  const disclosure = dialog.querySelector('.campaign-disclosure');
  const featured = dialog.querySelector('.campaign-featured');
  const dealsGrid = dialog.querySelector('.campaign-deal-grid');
  const dealNote = dialog.querySelector('.campaign-deal-note');
  const featuredAction = dialog.querySelector('.campaign-featured-action');
  const vyroSection = dialog.querySelector('#vyro-section');
  const vyroGrid = vyroSection.querySelector('.campaign-deal-grid');
  const vyroNote = vyroSection.querySelector('.campaign-deal-note');
  const clipeamosSection = dialog.querySelector('#clipeamos-section');
  const clipeamosGrid = clipeamosSection.querySelector('.campaign-deal-grid');
  const clipeamosNote = clipeamosSection.querySelector('.campaign-deal-note');
  const vyroLoginBtn = dialog.querySelector('#vyro-login-btn');
  const uploadForm = dialog.querySelector('#clipeamos-upload');
  const campaignSelect = dialog.querySelector('#clipeamos-campaign');
  const linksInput = dialog.querySelector('#clipeamos-links');
  const titleInput = dialog.querySelector('#clipeamos-title');
  const uploadBtn = dialog.querySelector('#clipeamos-upload-btn');
  const uploadStatus = dialog.querySelector('#clipeamos-upload-status');

  vyroLoginBtn.addEventListener('click', async () => {
    vyroLoginBtn.textContent = 'Opening the Vyro window…';
    try {
      await fetch('/campaigns/vyro/login', { method: 'POST' });
      vyroNote.textContent = 'Sign in at app.vyro.com inside that window once — the profile keeps your session.';
    } catch {
      vyroNote.textContent = 'Could not open the Vyro window. Try again.';
    }
    vyroLoginBtn.textContent = 'Login Vyro';
  });

  uploadForm.addEventListener('submit', async event => {
    event.preventDefault();
    const links = linksInput.value.split('\n').map(line => line.trim()).filter(Boolean);
    if (!links.length) {
      uploadStatus.textContent = 'Paste at least one clip link.';
      return;
    }
    uploadBtn.disabled = true;
    uploadStatus.textContent = 'Sending to Clipeamos…';
    try {
      const reply = await fetch('/campaigns/clipeamos/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaign: campaignSelect.value, links, title: titleInput.value.trim() }),
      });
      if (!reply.ok) throw new Error('upload failed');
      const data = await reply.json();
      uploadStatus.textContent = data.message || 'Done.';
      if (data.ok) {
        linksInput.value = '';
        titleInput.value = '';
      }
    } catch {
      uploadStatus.textContent = 'Could not send — check the Clipeamos window.';
    }
    uploadBtn.disabled = false;
  });
  let currentFilter = 'all';
  let platforms = [];
  let loadNumber = 0;

  async function loadDeals(platform, attempt) {
    if (!platform) return;
    featured.hidden = false;
    featuredAction.replaceChildren(element('span', 'campaign-disclosure', 'Affiliate link'),
      affiliateLink(platform, platform.action || 'Join Content Rewards'));
    dealNote.textContent = 'Checking open campaigns…';
    try {
      const reply = await fetch('/campaigns/deals', { cache: 'no-store' });
      if (!reply.ok) throw new Error('Public deals unavailable');
      const data = await reply.json();
      if (attempt !== loadNumber) return;
      dealsGrid.replaceChildren(...data.deals.map(dealCard));
      const checked = data.checked && new Date(data.checked);
      dealNote.textContent = data.deals.length
        ? 'Checked ' + checked.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) +
          ' · USD · Check each brief for eligibility and payout terms.'
        : 'No featured offers are available right now.';
    } catch {
      if (attempt === loadNumber) dealNote.textContent = 'Featured offers are temporarily unavailable.';
    }
  }

  function sourceCard(offer) {
    const card = element('article', 'campaign-deal');
    if (offer.image) {
      const poster = element('div', 'campaign-poster');
      const img = element('img');
      img.src = offer.image;
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      poster.append(img);
      card.append(poster);
    }
    const body = element('div', 'campaign-deal-body');
    const amount = element('div', 'campaign-money');
    amount.append(element('strong', '', wholeUsd.format(offer.amount)),
      element('span', '', offer.unit || 'per 1M views'));
    body.append(amount, element('h4', '', offer.title));
    const facts = [offer.brand, offer.age, offer.status === 'locked' ? 'Locked for new posts' : 'Open'];
    body.append(element('p', '', facts.filter(Boolean).join(' · ')));
    const actions = element('div', 'campaign-deal-actions');
    const link = element('a', 'mini-btn campaign-copy', 'View campaign ↗');
    link.href = offer.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    actions.append(link);
    body.append(actions);
    card.append(body);
    return card;
  }

  function clipeamosCard(campaign) {
    const card = element('article', 'campaign-deal');
    const body = element('div', 'campaign-deal-body');
    const amount = element('div', 'campaign-money');
    amount.append(element('strong', '', campaign.cpm || 'CPM'),
      element('span', '', campaign.budget || 'per 1,000 views'));
    body.append(amount, element('h4', '', campaign.title));
    const facts = (campaign.networks || []).join(' · ');
    if (facts) body.append(element('p', '', facts));
    const actions = element('div', 'campaign-deal-actions');
    const link = element('a', 'mini-btn campaign-copy', 'Open campaign ↗');
    link.href = campaign.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    actions.append(link);
    body.append(actions);
    card.append(body);
    return card;
  }

  async function loadVyro() {
    vyroSection.hidden = false;
    vyroNote.textContent = 'Checking Vyro campaigns…';
    try {
      const reply = await fetch('/campaigns/vyro', { cache: 'no-store' });
      if (!reply.ok) throw new Error('Vyro unavailable');
      const data = await reply.json();
      vyroGrid.replaceChildren(...data.offers.map(sourceCard));
      vyroNote.textContent = data.offers.length
        ? 'Open campaigns · pay per 1M verified views. Check each brief for terms.'
        : 'No Vyro campaigns are listed right now.';
    } catch {
      vyroNote.textContent = 'Vyro campaigns are temporarily unavailable.';
    }
  }

  async function loadClipeamos(force = false) {
    clipeamosSection.hidden = false;
    clipeamosNote.textContent = force ? 'Reading your Clipeamos campaigns…' : 'Checking your saved Clipeamos login…';
    try {
      const reply = await fetch('/campaigns/clipeamos' + (force ? '?force=true' : ''), { cache: 'no-store' });
      if (!reply.ok) throw new Error('Clipeamos unavailable');
      const data = await reply.json();
      clipeamosGrid.replaceChildren();
      if (!data.logged_in) {
        const button = element('button', 'mini-btn', 'Sign in to Clipeamos');
        button.type = 'button';
        button.onclick = async () => {
          button.textContent = 'Opening the Clipeamos window…';
          try {
            await fetch('/campaigns/clipeamos/login', { method: 'POST' });
            const refresh = element('button', 'mini-btn', 'Refresh');
            refresh.type = 'button';
            refresh.onclick = () => loadClipeamos(true);
            clipeamosNote.replaceChildren(
              element('span', '', 'Sign in inside that window once — your profile keeps the session. '), refresh);
          } catch {
            button.textContent = 'Could not open the window. Try again.';
          }
        };
        clipeamosNote.replaceChildren(button);
      } else {
        clipeamosGrid.replaceChildren(...data.campaigns.map(clipeamosCard));
        campaignSelect.replaceChildren(...data.campaigns.map(c => {
          const option = element('option', '', c.title);
          option.value = c.title;
          return option;
        }));
        uploadForm.hidden = false;
        clipeamosNote.textContent = data.campaigns.length
          ? 'Your active Clipeamos campaigns, read from your saved login. Publish a clip, paste its link below and send it straight to the campaign.'
          : 'No campaigns listed right now — check the app for briefs.';
      }
    } catch {
      clipeamosNote.textContent = 'Clipeamos is temporarily unavailable.';
    }
  }

  function render() {
    for (const button of chips.children) {
      button.setAttribute('aria-pressed', button.dataset.filter === currentFilter);
    }
    const visible = platforms.filter(platform => {
      if (currentFilter === 'all') return true;
      if (currentFilter === 'gaming') return platform.good_for.some(tag => tag === 'GTA' || tag === 'Streams');
      return platform.good_for.includes(currentFilter);
    });
    feedback.textContent = visible.length ? '' : platforms.length ? 'No platforms match this filter.' :
      'Affiliate campaigns will appear here when their partner links are available.';
    grid.replaceChildren(...visible.map(cardFor));
  }

  for (const [key, label] of filters) {
    const button = element('button', 'campaign-filter', label);
    button.type = 'button';
    button.dataset.filter = key;
    button.addEventListener('click', () => {
      currentFilter = key;
      render();
    });
    chips.append(button);
  }

  async function open(filter = 'all') {
    const attempt = ++loadNumber;
    currentFilter = filter;
    chips.hidden = true;
    disclosure.hidden = true;
    featured.hidden = true;
    vyroSection.hidden = true;
    clipeamosSection.hidden = true;
    uploadForm.hidden = true;
    vyroGrid.replaceChildren();
    clipeamosGrid.replaceChildren();
    dealsGrid.replaceChildren();
    grid.replaceChildren();
    feedback.textContent = 'Loading campaigns…';
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    try {
      const response = await fetch('/campaigns', { cache: 'no-store' });
      if (!response.ok) throw new Error('Campaigns unavailable');
      const data = await response.json();
      if (attempt !== loadNumber) return;
      platforms = data.platforms.filter(platform => platform.referral_url);
      disclosure.hidden = !platforms.length;
      chips.hidden = platforms.length < 2;
      if (chips.hidden) currentFilter = 'all';
      render();
      loadDeals(platforms.find(platform => platform.id === 'contentrewards'), attempt);
      loadVyro();
      loadClipeamos();
    } catch {
      if (attempt !== loadNumber) return;
      feedback.textContent = 'Campaigns could not load. ';
      const retry = element('button', 'mini-btn', 'Retry');
      retry.type = 'button';
      retry.onclick = () => open(currentFilter);
      feedback.append(retry);
    }
  }

  dialog.querySelector('[data-campaign-close]').onclick = () => dialog.close();
  document.getElementById('side-campaigns').onclick = () => open();
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-campaign-clip]');
    if (!trigger) return;
    const game = trigger.dataset.campaignClip;
    open(/\bgta|grand theft auto/i.test(game) ? 'GTA' : game ? 'gaming' : 'all');
  });
})();
