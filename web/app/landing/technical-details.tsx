"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { TypeField } from "./type-field";

type ContractLink = { label: string; network: string; address: string; url: string };

const tabs = [{ id: "relay", name: "Relay" }, { id: "limits", name: "Limits" }, { id: "contracts", name: "Contracts" }] as const;
type Tab = (typeof tabs)[number]["id"];
const notes = {
  relay: [
    ["One fill ID.", "The Base fill, Reactive request, and Unichain result carry the same identifier."],
    ["One authorized callback.", "The vault checks the Omni proxy and Reactive sender before it can trade."],
  ],
  limits: [
    ["10 seconds.", "The deadline is set by the Base quote and checked on Unichain."],
    ["Exact output.", "A failed swap leaves the vault’s DemoUSD reserve available. The Base sale stays settled."],
  ],
} as const;
const pendingContracts = "Contract addresses appear after testnet deployment.";

export function TechnicalDetails({ contracts }: { contracts: ContractLink[] }) {
  const [active, setActive] = useState<Tab>("relay");
  const [copyNotice, setCopyNotice] = useState("");
  const buttons = useRef<HTMLDivElement>(null);
  const activeCopy = active === "contracts"
    ? contracts.map(({ label, network, address }) => `${label} ${network} ${address}`).join(" ") || pendingContracts
    : notes[active].map(([label, text]) => `${label} ${text}`).join(" ");

  function choose(tab: Tab) {
    setActive(tab);
    setCopyNotice("");
  }

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "ArrowLeft": next = (index - 1 + tabs.length) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    choose(tabs[next].id);
    (buttons.current?.children[next] as HTMLButtonElement | undefined)?.focus();
  }

  async function copy(contract: ContractLink) {
    try {
      await navigator.clipboard.writeText(contract.address);
      setCopyNotice(`${contract.label} address copied.`);
    } catch {
      setCopyNotice("Select the address to copy it.");
    }
  }

  return (
    <div className="fh-details">
      <TypeField seed={7} variant="note" copy={activeCopy} />
      <div className="fh-tabs" role="tablist" aria-label="Hedge specifications" ref={buttons}>
        {tabs.map((tab, index) => (
          <button type="button" key={tab.id} id={`fh-tab-${tab.id}`} role="tab" aria-selected={active === tab.id}
            aria-controls={`fh-panel-${tab.id}`} tabIndex={active === tab.id ? 0 : -1} onClick={() => choose(tab.id)} onKeyDown={(event) => move(event, index)}>
            {tab.name}
          </button>
        ))}
      </div>
      <div className="fh-tab-content" id="fh-panel-relay" role="tabpanel" aria-labelledby="fh-tab-relay" hidden={active !== "relay"} tabIndex={0}>
        {notes.relay.map(([label, text]) => <p key={label}><strong>{label}</strong> {text}</p>)}
      </div>
      <div className="fh-tab-content" id="fh-panel-limits" role="tabpanel" aria-labelledby="fh-tab-limits" hidden={active !== "limits"} tabIndex={0}>
        {notes.limits.map(([label, text]) => <p key={label}><strong>{label}</strong> {text}</p>)}
      </div>
      <div className="fh-tab-content" id="fh-panel-contracts" role="tabpanel" aria-labelledby="fh-tab-contracts" hidden={active !== "contracts"} tabIndex={0}>
        {contracts.length ? (
          <ul className="fh-contracts">
            {contracts.map((contract) => (
              <li key={contract.address}>
                <span>{contract.label} / {contract.network}</span>
                <a href={contract.url} target="_blank" rel="noreferrer"><code>{contract.address}</code></a>
                <button type="button" onClick={() => void copy(contract)} aria-label={`Copy ${contract.label} address`}>Copy</button>
              </li>
            ))}
          </ul>
        ) : <p>{pendingContracts}</p>}
      </div>
      <p role="status" className="fh-copy-status">{copyNotice}</p>
    </div>
  );
}
