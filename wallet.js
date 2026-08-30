const SOMNIA_TESTNET = {
  chainId: '0xc488',
  chainName: 'Somnia Testnet',
  nativeCurrency: { name: 'Somnia', symbol: 'STT', decimals: 18 },
  rpcUrls: ['https://dream-rpc.somnia.network'],
  blockExplorerUrls: ['https://testnet.somniascan.io']
};

const button = document.querySelector('.wallet-button');
const shortAddress = address => `${address.slice(0, 6)}...${address.slice(-4)}`;

function setButtonTone(color = '', borderColor = '') {
  if (!button) return;
  button.style.color = color;
  button.style.borderColor = borderColor;
}

function setWalletState(address) {
  if (!button) return;
  if (address) {
    button.dataset.address = address;
    button.textContent = shortAddress(address);
    button.title = 'Wallet connected. Click to clear the local session.';
    setButtonTone('#b6f09a', 'rgba(182, 240, 154, .65)');
    window.dispatchEvent(new CustomEvent('peerlyn:wallet', { detail: { address } }));
    return;
  }
  delete button.dataset.address;
  button.textContent = 'Connect wallet';
  button.title = 'Connect an injected wallet';
  setButtonTone('', '');
  window.dispatchEvent(new CustomEvent('peerlyn:wallet', { detail: { address: null } }));
}

function showWalletMessage(message) {
  if (!button) return;
  button.textContent = message;
  setButtonTone('#ff9a63', 'rgba(255, 154, 99, .75)');
  window.setTimeout(() => setWalletState(null), 2600);
}

async function ensureSomniaTestnet() {
  const current = await window.ethereum.request({ method: 'eth_chainId' });
  if (current.toLowerCase() === SOMNIA_TESTNET.chainId) return;
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: SOMNIA_TESTNET.chainId }]
    });
  } catch (error) {
    if (error.code !== 4902) throw error;
    await window.ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [SOMNIA_TESTNET]
    });
  }
}

async function connectWallet() {
  if (!window.ethereum) {
    showWalletMessage('Wallet not found');
    window.open('https://metamask.io/download/', '_blank', 'noopener,noreferrer');
    return;
  }
  try {
    const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
    await ensureSomniaTestnet();
    setWalletState(accounts[0]);
  } catch (error) {
    showWalletMessage(error.code === 4001 ? 'Request declined' : 'Connection failed');
    console.error('Peerlyn wallet connection failed', error);
  }
}

window.peerlynWallet = { connect: connectWallet, address: () => button?.dataset.address || null };

button?.addEventListener('click', async () => {
  if (button.dataset.address) {
    setWalletState(null);
    return;
  }
  await connectWallet();
});

if (window.ethereum) {
  window.ethereum.request({ method: 'eth_accounts' })
    .then(accounts => setWalletState(accounts[0]))
    .catch(() => {});
  window.ethereum.on?.('accountsChanged', accounts => setWalletState(accounts[0]));
  window.ethereum.on?.('chainChanged', () => window.location.reload());
}
