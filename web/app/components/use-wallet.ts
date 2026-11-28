import { useEffect, useState } from "react";
import type { Address } from "viem";
import { activeAccount, baseChain, chainNumber, injectedProvider, switchWalletChain, type WalletChain } from "../../lib/wallet";

export function useWallet(enabled: boolean) {
  const [account, setAccount] = useState<Address | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const provider = injectedProvider();
    if (!provider) return;
    let active = true;
    let accountChanged = false;
    let chainChanged = false;

    function onAccounts(accounts: Address[]) {
      accountChanged = true;
      setAccount(activeAccount(accounts));
    }
    function onChain(chain: string) {
      chainChanged = true;
      setChainId(chainNumber(chain));
    }
    function onDisconnect() {
      accountChanged = true;
      chainChanged = true;
      setAccount(null);
      setChainId(null);
    }

    provider.on?.("accountsChanged", onAccounts);
    provider.on?.("chainChanged", onChain);
    provider.on?.("disconnect", onDisconnect);
    void Promise.allSettled([
      provider.request({ method: "eth_accounts" }), provider.request({ method: "eth_chainId" }),
    ]).then(([accounts, chain]) => {
      if (!active) return;
      if (!accountChanged) setAccount(accounts.status === "fulfilled" ? activeAccount(accounts.value) : null);
      if (!chainChanged) setChainId(chain.status === "fulfilled" ? chainNumber(chain.value) : null);
    });
    return () => {
      active = false;
      provider.removeListener?.("accountsChanged", onAccounts);
      provider.removeListener?.("chainChanged", onChain);
      provider.removeListener?.("disconnect", onDisconnect);
    };
  }, [enabled]);

  async function connect() {
    const provider = injectedProvider();
    if (!provider) throw new Error("Open FillHedge in a browser with an Ethereum wallet, or use Sponsored mode.");
    const connected = activeAccount(await provider.request({ method: "eth_requestAccounts" }));
    if (!connected) throw new Error("Select an account in your wallet.");
    setAccount(connected);
    setChainId(chainNumber(await provider.request({ method: "eth_chainId" })));
  }

  async function switchNetwork(chain: WalletChain = baseChain) {
    const provider = injectedProvider();
    if (!provider) throw new Error("Your wallet is disconnected.");
    await switchWalletChain(provider, chain);
    setChainId(chainNumber(await provider.request({ method: "eth_chainId" })));
  }

  return { account: enabled ? account : null, chainId: enabled ? chainId : null, connect, switchNetwork };
}
