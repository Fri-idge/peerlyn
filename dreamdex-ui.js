const state = { providers: [], markets: [], provider: 'all', selected: null, detail: null, outcome: 'YES', price: null, wallet: null, balance: null, preview: false };
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = value => value ? `${value.slice(0, 6)}...${value.slice(-4)}` : 'Unknown wallet';
const number = (value, digits = 2) => Number.isFinite(Number(value)) ? Number(value).toLocaleString(undefined, { maximumFractionDigits: digits }) : 'Unavailable';
const date = value => value ? new Date(Number(value) * (Number(value) < 1e12 ? 1000 : 1)).toLocaleString() : 'Unavailable';

function sourceLabel(market) { return market.source === 'DreamDEX' ? 'DreamDEX' : `${market.source} · Informational`; }
function marketSignal(market) { return market.source === 'DreamDEX' ? 'Review live activity' : 'External market'; }
function intervalLabel(sec) {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n === 900) return '15m';
  if (n === 3600) return '1h';
  if (n === 14400) return '4h';
  if (n === 86400) return '24h';
  if (n % 86400 === 0) return `${n / 86400}d`;
  if (n % 3600 === 0) return `${n / 3600}h`;
  if (n % 60 === 0) return `${n / 60}m`;
  return `${n}s`;
}
function windowLabel(market) {
  const interval = intervalLabel(market.intervalSec ?? market.dreamdex?.intervalSec);
  const ends = market.expiry ? date(market.expiry) : null;
  if (interval && ends) return `${interval} window · ends ${ends}`;
  if (interval) return `${interval} window`;
  if (ends) return `Ends ${ends}`;
  return 'End time unavailable';
}
function cardTitle(market) {
  const interval = intervalLabel(market.intervalSec ?? market.dreamdex?.intervalSec);
  const base = market.question || 'Question unavailable';
  return interval ? `${base} · ${interval}` : base;
}
function getFilteredMarkets() { return state.provider === 'all' ? state.markets : state.markets.filter(market => market.source === state.provider); }

function renderProviderNotices() {
  if (!$('provider-notices')) return;
  $('provider-notices').innerHTML = state.providers.filter(p => p.status !== 'available').map(p => `<div class="provider-notice"><strong>${esc(p.source)} unavailable</strong><span>${esc(p.error || 'No live data returned')}</span></div>`).join('');
}

function renderCards() {
  const markets = getFilteredMarkets();
  const grid = $('market-grid');
  if ($('provider-status')) $('provider-status').textContent = `${markets.length} real market${markets.length === 1 ? '' : 's'} available`;
  if (!grid) return;
  grid.innerHTML = markets.length ? markets.map((market, index) => `<article class="market-card${index === 0 ? ' featured' : ''}" data-market-key="${esc(`${market.source}:${market.sourceMarketId}`)}" role="button" tabindex="0"><div class="card-top"><span class="source-badge">${esc(market.source)}</span><span class="card-status">${esc([intervalLabel(market.intervalSec), market.status].filter(Boolean).join(' · ') || 'Unavailable')}</span></div><h3>${esc(cardTitle(market))}</h3><div class="card-outcomes"><div><span>YES</span><strong>${market.yesPrice == null ? '--' : `${(market.yesPrice * 100).toFixed(0)}¢`}</strong></div><div><span>NO</span><strong>${market.noPrice == null ? '--' : `${(market.noPrice * 100).toFixed(0)}¢`}</strong></div></div><div class="card-meta"><span>${esc(windowLabel(market))}</span><span>${esc(sourceLabel(market))}</span></div><div class="card-signal"><span>Peerlyn</span><strong>${esc(marketSignal(market))}</strong></div><button class="view-market" type="button">View market <span>→</span></button></article>`).join('') : '<div class="market-empty"><h3>No live markets are currently available.</h3><p>Peerlyn does not substitute demo markets or invented prices. Check provider status and try again.</p></div>';
}

function setDetailVisibility(show) { $('markets').hidden = show; $('market-detail').hidden = !show; window.scrollTo({ top: 0, behavior: 'smooth' }); }
function resetDetail() { state.detail = null; state.selected = null; state.price = null; state.preview = false; $('pretrade-content').innerHTML = '<div class="empty-data">Select a market to load available public counterparty data.</div>'; }

function pricesFromDetail(detail) {
  if (!detail) return { yes: null, no: null, book: null };
  const book = detail.dreamdex?.book?.yes || detail.book?.yes;
  const yesAsk = Number(book?.asks?.[0]?.[0]); const yesBid = Number(book?.bids?.[0]?.[0]);
  const yes = Number.isFinite(yesAsk) ? yesAsk : (detail.lastPrice ?? detail.yesPrice ?? detail.dreamdex?.lastPrice ?? detail.dreamdex?.yesPrice ?? null);
  const no = Number.isFinite(yesBid) ? 1 - yesBid : (detail.noPrice ?? detail.dreamdex?.noPrice ?? (yes == null ? null : 1 - Number(yes)));
  return { yes, no, book };
}

function updatePredictionPanel() {
  const detail = state.detail; const prices = pricesFromDetail(detail); state.price = state.outcome === 'YES' ? prices.yes : prices.no;
  const amount = Number($('trade-amount').value || 0); const shares = state.price && amount > 0 ? amount / state.price : 0;
  $('detail-yes-price').textContent = prices.yes == null ? '--' : `${(prices.yes * 100).toFixed(0)}¢`;
  $('detail-no-price').textContent = prices.no == null ? '--' : `${(prices.no * 100).toFixed(0)}¢`;
  $('trade-price').textContent = state.price == null ? '--' : `${(state.price * 100).toFixed(1)}¢`;
  $('trade-shares').textContent = shares ? `${number(shares, 4)} ${state.outcome}` : '--';
  $('trade-payout').textContent = shares ? `${number(shares, 4)} tUSDC` : '--';
  const tradable = state.detail?.execution === 'supported';
  const submit = $('trade-submit');
  if (submit) {
    submit.disabled = false;
    submit.textContent = tradable ? `${state.preview ? 'Submit' : 'Preview'} Predict ${state.outcome}` : 'Informational only';
    submit.dataset.outcome = state.outcome;
  }
  if (!state.preview && $('trade-status')) $('trade-status').textContent = tradable ? 'Enter an amount, then preview. Wallet in the header is used to sign.' : 'External market · Peerlyn does not execute here';
}

function renderIntelligence(market) {
  if (market.source !== 'DreamDEX') { $('market-signal').textContent = 'External market'; $('intelligence-concentration').textContent = 'Unavailable'; $('intelligence-counterparties').textContent = 'Unavailable'; $('intelligence-large').textContent = 'Unavailable'; $('intelligence-activity').textContent = 'Unavailable'; $('pretrade-content').innerHTML = `<div class="external-note"><strong>Informational market</strong><p>Peerlyn can show this market for comparison, but cannot trade it through DreamDEX.</p>${market.sourceUrl ? `<a href="${esc(market.sourceUrl)}" target="_blank" rel="noreferrer">Open original market ↗</a>` : ''}</div>`; return; }
  const ownersError = state.detail?.ownersError;
  const fillsError = state.detail?.fillsError;
  if (ownersError) {
    $('market-signal').textContent = 'Ownership request failed';
    $('intelligence-concentration').textContent = 'Fetch failed';
    $('intelligence-counterparties').textContent = 'Fetch failed';
    $('intelligence-large').textContent = 'Fetch failed';
    $('intelligence-activity').textContent = fillsError ? 'Fills request failed' : (state.detail?.fills?.length ? `${state.detail.fills.length} public fills` : 'No public fills indexed');
    $('pretrade-content').innerHTML = `<p class="profile-note">Maker ownership could not be loaded: ${esc(ownersError)}. This is a fetch failure, not an unknown wallet. Peerlyn will not invent counterparties.</p>`;
    return;
  }
  const owners = market.dreamdex?.book?.yes?.owners || []; const totals = new Map();
  owners.forEach(order => totals.set(order.owner, (totals.get(order.owner) || 0) + Number(order.quantity || 0)));
  const makers = [...totals.entries()].sort((a, b) => b[1] - a[1]); const total = makers.reduce((sum, row) => sum + row[1], 0); const topShare = total && makers.length ? makers[0][1] / total : 0;
  $('market-signal').textContent = !total ? 'Ownership incomplete' : topShare >= .5 ? 'High concentration' : topShare >= .25 ? 'Moderate concentration' : 'Distributed makers';
  $('intelligence-concentration').textContent = !total ? 'Unknown' : `${(topShare * 100).toFixed(1)}% top maker`;
  $('intelligence-counterparties').textContent = makers.length ? String(makers.length) : 'Unknown';
  $('intelligence-large').textContent = topShare >= .25 ? 'Observed' : total ? 'Limited' : 'Unknown';
  $('intelligence-activity').textContent = fillsError ? 'Fills request failed' : market.dreamdex?.book?.yes ? 'Live book' : 'Unavailable';
  const fillNote = fillsError ? `Fill history request failed: ${esc(fillsError)}.` : `${state.detail.fills?.length || 0} public fills.`;
  $('pretrade-content').innerHTML = makers.length ? `<p class="profile-note">Based on ${makers.length} observable book makers. ${fillNote} Select a wallet to inspect available cross-market history.</p><div class="maker-list">${makers.slice(0, 5).map(([address, quantity]) => `<button class="maker-button" data-maker="${esc(address)}"><strong>${esc(short(address))}</strong><span>${number(quantity, 3)} tokens</span><span>${total ? ((quantity / total) * 100).toFixed(1) : 0}%</span></button>`).join('')}</div>` : `<p class="profile-note">The selected market returned no resting maker owners. ${fillNote} Peerlyn will not infer wallets.</p>`;
  $('pretrade-content').querySelectorAll('.maker-button').forEach(button => button.addEventListener('click', () => loadCounterparty(button.dataset.maker)));
}

async function loadCounterparty(address) {
  $('pretrade-content').insertAdjacentHTML('afterbegin', `<div class="profile-loading">Loading public history for ${esc(short(address))}...</div>`);
  try {
    const response = await fetch(`/api/dreamdex/intelligence?address=${encodeURIComponent(address)}`); const payload = await response.json(); if (!response.ok) throw new Error(payload.error);
    const summary = payload.summary || {}; const trades = (payload.trades || []).slice(0, 6);
    $('pretrade-content').innerHTML = `<div class="selected-maker"><div class="selected-maker-top"><strong>${esc(short(address))}</strong><span>${esc(address)}</span></div><div class="intelligence-stats compact"><div><span>Public fills</span><strong>${summary.fills || 0}</strong></div><div><span>Avg size</span><strong>${number(summary.averageSize, 3)}</strong></div><div><span>Markets</span><strong>${summary.marketsTraded || 0}</strong></div></div><div class="badge">${summary.fills < 5 ? 'Insufficient history' : summary.observedTwoSided ? 'Observed on YES and NO' : 'Observed public activity'}</div><p class="profile-note">${summary.makerFills || 0} maker fills and ${summary.takerFills || 0} taker fills observed. This is public fills context, not a verdict about identity or intent.</p>${trades.length ? `<div class="history-list">${trades.map(trade => `<div class="history-row"><strong>${esc(trade.market?.asset || 'Event')} ${esc(trade.market?.interval || '')}</strong><span>${esc(trade.side || 'Unknown')}</span><small>${number(trade.quantity, 3)} tokens at ${(Number(trade.price) * 100).toFixed(1)}% · ${trade.asMaker ? 'maker' : 'taker'}</small></div>`).join('')}</div>` : '<div class="empty-data">No public Event Contract history indexed for this wallet.</div>'}</div>`;
  } catch (error) { $('pretrade-content').innerHTML = `<div class="profile-loading">Cross-market history unavailable: ${esc(error.message)}. Selected-market data remains separate and incomplete.</div>`; }
}

function renderAdvanced(detail) {
  if (detail.source !== 'DreamDEX') { $('asks').innerHTML = '<div class="empty-data">External order-book data is not connected in this Peerlyn adapter.</div>'; $('bids').innerHTML = ''; $('fills-list').innerHTML = ''; return; }
  const book = detail.dreamdex?.book?.yes; const owners = book?.owners || [];
  const render = (id, rows, bid) => { $(id).innerHTML = (rows || []).map(row => { const count = owners.filter(owner => owner.isBid === bid && Math.abs(owner.price - Number(row[0])) < .000001).length; return `<div class="book-row"><span class="${bid ? 'bid-price' : 'ask-price'}">${(Number(row[0]) * 100).toFixed(1)}¢</span><span>${number(row[1], 3)}</span><span>${count ? `${count} maker${count === 1 ? '' : 's'}` : 'owner unknown'}</span></div>`; }).join('') || '<div class="empty-data">Order book unavailable.</div>'; };
  render('asks', book?.asks, false); render('bids', book?.bids, true);
  const prices = pricesFromDetail(detail); $('advanced-card')?.querySelector('.mid-price strong')?.replaceChildren(document.createTextNode(prices.yes == null || prices.no == null ? '--' : `${((prices.yes + (1 - prices.no)) / 2 * 100).toFixed(1)}¢`));
  if (detail.fillsError) {
    $('fills-list').innerHTML = `<div class="empty-data">Fills request failed: ${esc(detail.fillsError)}. This is not an empty history.</div>`;
  } else {
    $('fills-list').innerHTML = (detail.fills || []).map(fill => { const maker = fill.maker || fill.info?.maker; const taker = fill.taker || fill.info?.taker || fill.info?.takerOrder?.owner; const hash = fill.txHash; return `<div class="advanced-fill"><span>${esc(fill.side || 'TRADE')}</span><strong>${(Number(fill.price) * 100).toFixed(1)}¢</strong><small>${number(fill.amount, 3)} · ${fill.timestamp ? new Date(fill.timestamp).toLocaleString() : 'Unknown time'}</small><small>maker ${esc(maker || 'Unknown')} · taker ${esc(taker || 'Unknown')}</small>${hash ? `<a class="tx-link" href="https://shannon-explorer.somnia.network/tx/${esc(hash)}" target="_blank" rel="noreferrer">${esc(hash.slice(0, 10))}…}</a>` : ''}</div>`; }).join('') || '<div class="empty-data">No public fills indexed.</div>';
  }
}

function polymarketRoleLine(fill) {
  if (fill.roleSource !== 'onchain' || !fill.walletRole) return `<small>observed wallet ${esc(fill.wallet || 'Unknown')} · role unresolved${fill.roleNote ? ` (${esc(fill.roleNote)})` : ''}</small>`;
  if (fill.walletRole === 'taker') {
    const counter = fill.maker ? `maker ${esc(fill.maker)}` : `${fill.makers?.length || fill.fillCount || 0} makers`;
    return `<small>taker ${esc(fill.taker)} · vs ${counter}</small>`;
  }
  return `<small>maker ${esc(fill.maker)} · taker ${esc(fill.taker)}</small>`;
}

function renderPolymarketFills(payload, scoped) {
  const list = $('polymarket-fills-list');
  if (!list) return;
  const trades = payload?.trades || [];
  if (payload?.error) { list.innerHTML = `<div class="empty-data">Polymarket fills unavailable: ${esc(payload.error)}</div>`; return; }
  if (!trades.length) { list.innerHTML = `<div class="empty-data">${scoped ? 'No public Polymarket fills indexed for this market.' : 'No public Polymarket fills returned.'}</div>`; return; }
  const note = `<p class="profile-note">${scoped ? '' : 'Recent Polymarket public fills. These are not fills in the selected DreamDEX market. '}Maker/taker roles come from on-chain OrderFilled logs (${esc(payload.roleSource || 'unresolved')}), not from BUY/SELL. Observed wallets may be order signers rather than funders.</p>`;
  list.innerHTML = `${note}${trades.slice(0, 8).map(fill => `<div class="advanced-fill"><span>${esc(fill.side || fill.outcome || 'TRADE')}</span><strong>${fill.price == null ? '--' : `${(Number(fill.price) * 100).toFixed(1)}¢`}</strong><small>${number(fill.size, 4)} · ${fill.timestamp ? new Date(fill.timestamp * (fill.timestamp < 1e12 ? 1000 : 1)).toLocaleString() : 'Unknown time'}</small>${polymarketRoleLine(fill)}${fill.roleNote && fill.roleSource === 'onchain' ? `<small>${esc(fill.roleNote)}</small>` : ''}${fill.title ? `<small>${esc(fill.title)}</small>` : ''}${fill.transactionHash ? `<a class="tx-link" href="https://polygonscan.com/tx/${esc(fill.transactionHash)}" target="_blank" rel="noreferrer">${esc(fill.transactionHash.slice(0, 10))}…</a>` : ''}</div>`).join('')}`;
}

async function loadPolymarketFills(conditionId) {
  const list = $('polymarket-fills-list');
  if (list) list.innerHTML = '<div class="empty-data">Loading Polymarket public fills...</div>';
  try {
    const query = conditionId ? `conditionId=${encodeURIComponent(conditionId)}` : 'limit=12';
    const response = await fetch(`/api/polymarket/trades?${query}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Polymarket fills unavailable');
    renderPolymarketFills(payload, Boolean(conditionId));
  } catch (error) {
    if (list) list.innerHTML = `<div class="empty-data">Polymarket fills unavailable: ${esc(error.message)}</div>`;
  }
}

const basicOpen = window.openPeerlynMarket;
window.openPeerlynMarket = function (key) {
  const list = state.markets.length ? state.markets : (window.__peerlynBoot?.markets || []);
  if (list.find(item => `${item.source}:${item.sourceMarketId}` === key)) {
    openMarket(key);
    return true;
  }
  return typeof basicOpen === 'function' ? basicOpen(key) : false;
};

async function openMarket(key) {
  const list = state.markets.length ? state.markets : (window.__peerlynBoot?.markets || []);
  const market = list.find(item => `${item.source}:${item.sourceMarketId}` === key); if (!market) return;
  if (!state.markets.length) state.markets = list;
  state.selected = market; setDetailVisibility(true); $('detail-source').textContent = sourceLabel(market); $('detail-source-badge').textContent = market.source; $('market-question').textContent = market.question || 'Question unavailable'; $('market-description').textContent = market.description || '';
  $('market-window').textContent = intervalLabel(market.intervalSec ?? market.dreamdex?.intervalSec) || 'Unavailable'; $('market-expiry').textContent = date(market.expiry); $('market-volume').textContent = market.volume == null ? 'Unavailable' : number(market.volume); $('market-liquidity').textContent = market.liquidity == null ? 'Unavailable' : number(market.liquidity); $('trade-footnote').textContent = market.execution === 'supported' ? 'Real DreamDEX testnet execution · chain 50312 · wallet signature required.' : 'Informational external market · Peerlyn does not execute this market through DreamDEX.';
  $('detail-source').className = market.execution === 'supported' ? 'detail-source' : 'detail-source external';
  $('pretrade-content').innerHTML = '<div class="profile-loading">Loading real market details and public activity...</div>';
  state.detail = market;
  syncWalletFromHeader();
  updatePredictionPanel();
  if (market.execution !== 'supported') { renderIntelligence(market); renderAdvanced(market); loadPolymarketFills(market.conditionId); return; }
  loadPolymarketFills();
  try { const response = await fetch(`/api/dreamdex/market?symbol=${encodeURIComponent(market.symbol || market.sourceMarketId)}`); const payload = await response.json(); if (!response.ok) throw new Error(payload.error); state.detail = { ...market, ...payload.market, source: market.source, execution: market.execution, dreamdex: payload.market, fills: payload.fills || [], fillsError: payload.fillsError || null, ownersError: payload.ownersError || null, bookError: payload.bookError || null }; renderIntelligence(state.detail); renderAdvanced(state.detail); updatePredictionPanel(); } catch (error) { $('pretrade-content').innerHTML = `<div class="profile-loading">Market detail unavailable: ${esc(error.message)}</div>`; updatePredictionPanel(); }
}

let usedBootCatalog = false;
async function loadProviders({ force = false } = {}) {
  try {
    let payload;
    if (!force && !usedBootCatalog && (window.__peerlynBoot || window.__peerlynBootPromise)) {
      payload = window.__peerlynBoot || await window.__peerlynBootPromise;
      usedBootCatalog = true;
    } else {
      const response = await fetch(`/api/markets?t=${Date.now()}`, { cache: 'no-store' });
      payload = await response.json();
      if (!response.ok) throw new Error(payload.error);
      window.__peerlynBoot = payload;
      usedBootCatalog = true;
    }
    state.providers = payload.providers || [];
    state.markets = payload.markets || state.providers.flatMap(provider => provider.markets || []);
    renderProviderNotices();
    if (!$('market-detail') || $('market-detail').hidden) renderCards();
  } catch (error) {
    if ($('provider-status')) $('provider-status').textContent = 'Market discovery unavailable';
    if ($('market-grid') && !$('market-grid').querySelector('.market-card:not(.skel)')) {
      $('market-grid').innerHTML = `<div class="market-empty"><h3>No live markets are currently available.</h3><p>${esc(error.message)}</p></div>`;
    }
  }
}

document.addEventListener('click', event => {
  const filter = event.target.closest('.provider-filter');
  if (filter) {
    document.querySelectorAll('.provider-filter').forEach(item => item.classList.remove('active'));
    filter.classList.add('active');
    state.provider = filter.dataset.provider;
    renderCards();
    return;
  }
  const outcome = event.target.closest('.outcome-button');
  if (outcome) {
    document.querySelectorAll('.outcome-button').forEach(item => item.classList.remove('active'));
    outcome.classList.add('active');
    state.outcome = outcome.dataset.outcome;
    state.preview = false;
    updatePredictionPanel();
    return;
  }
  if (event.target.closest('#back-markets')) {
    resetDetail();
    setDetailVisibility(false);
  }
});
$('trade-amount')?.addEventListener('input', () => { state.preview = false; updatePredictionPanel(); });
$('trade-submit')?.addEventListener('click', event => { event.preventDefault(); submitPrediction(); });

async function submitPrediction() {
  syncWalletFromHeader();
  if (state.detail?.execution !== 'supported') {
    $('trade-status').textContent = 'External market · Peerlyn does not execute here';
    return;
  }
  const amount = Number($('trade-amount')?.value || 0);
  if (!state.price) { $('trade-status').textContent = 'Price unavailable. Pick a live DreamDEX market.'; return; }
  if (!(amount > 0)) { $('trade-status').textContent = 'Enter an amount in tUSDC first.'; return; }
  if (!state.wallet) {
    $('trade-status').textContent = 'Connect wallet to continue';
    await window.peerlynWallet?.connect();
    syncWalletFromHeader();
    if (!state.wallet) return;
  }
  if (!state.preview) {
    state.preview = true;
    updatePredictionPanel();
    $('trade-status').textContent = `Preview ready · Predict ${state.outcome} with real DreamDEX testnet data.`;
    return;
  }
  const quantity = amount / state.price;
  try {
    $('trade-status').textContent = 'Submitting · building the real testnet order';
    const response = await fetch('/api/dreamdex/order-intent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: state.detail.symbol || state.detail.dreamdex?.symbol, outcome: state.outcome, quantity, price: state.price, address: state.wallet, timeInForce: 'IOC' }) });
    const intent = await response.json();
    if (!response.ok) throw new Error(intent.error);
    const send = async call => {
      if (!call) return null;
      const hash = await window.ethereum.request({ method: 'eth_sendTransaction', params: [{ from: state.wallet, to: call.to, data: call.data, value: `0x${BigInt(call.value || '0').toString(16)}` }] });
      $('trade-status').textContent = `Pending · ${short(hash)}`;
      for (let i = 0; i < 90; i += 1) {
        const receipt = await window.ethereum.request({ method: 'eth_getTransactionReceipt', params: [hash] });
        if (receipt) { if (receipt.status !== '0x1') throw new Error('Mined but reverted'); return hash; }
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      throw new Error('Confirmation timed out');
    };
    if (intent.approval) await send(intent.approval);
    const hash = await send(intent.order);
    $('trade-status').textContent = `Confirmed · ${hash}`;
    $('posttrade-content').innerHTML = `<div class="actual-label">Confirmed prediction</div><h3>Predict ${esc(state.outcome)} confirmed on Somnia testnet</h3><p class="profile-note">The transaction receipt succeeded. Account data is refreshing from DreamDEX.</p>`;
    state.preview = false;
    if (state.wallet) loadUserData(state.wallet);
  } catch (error) {
    $('trade-status').textContent = /reject|declin/i.test(error.message) ? 'Rejected · no order was submitted' : `Failed · ${error.message}`;
  }
}

function syncWalletFromHeader() {
  const address = window.peerlynWallet?.address() || document.querySelector('.wallet-button')?.dataset.address || state.wallet || null;
  if (address && address !== state.wallet) applyConnectedWallet(address);
  else if (address) showWalletOnTrade(address);
  else showWalletOnTrade(null);
}

function showWalletOnTrade(address) {
  const el = $('trade-balance');
  if (!el) return;
  if (!address) {
    el.textContent = 'Connect wallet';
    el.classList.add('balance-action');
    el.title = 'Connect wallet';
    return;
  }
  el.textContent = `${short(address)} · loading`;
  el.classList.remove('balance-action');
  el.title = address;
}
function renderUserData(data) { state.balance = Number(data.balance?.tUSDC || 0); const el = $('trade-balance'); if (el) { el.textContent = `${number(state.balance, 4)} tUSDC`; el.classList.remove('balance-action'); el.title = data.address; } const rows = [...(data.openOrders || []).map(order => ['Open order', order.quantityRemaining, 'OPEN']), ...(data.positions || []).map(position => [`Outcome ${Number(position.outcomeIndex) === 0 ? 'YES' : 'NO'}`, position.balance, Number(position.status) >= 4 ? 'SETTLED' : 'LIVE'])]; $('user-panel').innerHTML = `<div class="account-summary"><div><span>Wallet</span><strong>${esc(short(data.address))}</strong></div><div><span>STT gas</span><strong>${number(data.balance?.STT, 5)}</strong></div><div><span>Test USDC</span><strong>${number(data.balance?.tUSDC, 4)}</strong></div></div>${rows.length ? `<div class="prediction-list">${rows.map(row => `<div class="prediction-row"><div><span>Prediction</span><strong>${row[0]}</strong></div><div><span>Amount</span><strong>${esc(row[1])}</strong></div><div><span>Status</span><strong>${row[2]}</strong></div></div>`).join('')}</div>` : '<div class="empty-data">No indexed open orders or outcome holdings for this wallet.</div>'}`; }
async function loadUserData(address) { try { const response = await fetch(`/api/dreamdex/user?address=${encodeURIComponent(address)}`); const payload = await response.json(); if (!response.ok) throw new Error(payload.error); renderUserData(payload); } catch (error) { if ($('trade-balance') && state.wallet) $('trade-balance').textContent = `${short(state.wallet)} · balance unavailable`; $('user-panel').innerHTML = `<div class="empty-data">Account data unavailable: ${esc(error.message)}</div>`; } }
function applyConnectedWallet(address) {
  state.wallet = address || null;
  showWalletOnTrade(state.wallet);
  if (state.wallet) loadUserData(state.wallet);
  if (state.detail) updatePredictionPanel();
}
window.addEventListener('peerlyn:wallet', event => applyConnectedWallet(event.detail?.address || null));
$('trade-balance')?.addEventListener('click', () => { if (!state.wallet) window.peerlynWallet?.connect(); });
if (document.querySelector('.wallet-button')?.dataset.address) applyConnectedWallet(document.querySelector('.wallet-button').dataset.address);
else setTimeout(syncWalletFromHeader, 300);
$('refresh')?.addEventListener('click', () => window.location.reload());
loadProviders().then(() => {
  syncWalletFromHeader();
  if (window.__peerlynPendingMarket) {
    const key = window.__peerlynPendingMarket;
    window.__peerlynPendingMarket = null;
    openMarket(key);
  }
});
window.setInterval(() => loadProviders({ force: true }), 30000);
