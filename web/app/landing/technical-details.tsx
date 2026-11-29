"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import { TypeField } from "./type-field";

const tabs = [{ id: "when", name: "When" }, { id: "limits", name: "Limits" }, { id: "result", name: "Result" }] as const;
type Tab = (typeof tabs)[number]["id"];
const notes = {
  when: [
    ["Minimum sale size", "Choose the smallest purchase that should trigger a buyback."],
    ["Buyback on or off", "Turn the buyback rule on when you want qualifying sales to replace inventory."],
  ],
  limits: [
    ["Maximum price", "Set the most you’re willing to pay per DemoETH when buying back the amount sold."],
    ["Time limit", "Choose how long the buyback can take after the original sale."],
  ],
  result: [
    ["Buyback completed", "The maker receives the replacement inventory on Unichain."],
    ["Buyback skipped or refused", "The maker keeps the sale payment. The inventory that wasn’t replaced remains visible in the result."],
  ],
} as const;

export function TechnicalDetails() {
  const [active, setActive] = useState<Tab>("when");
  const buttons = useRef<HTMLDivElement>(null);
  const activeCopy = notes[active].map(([label, text]) => `${label} ${text}`).join(" ");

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
    setActive(tabs[next].id);
    (buttons.current?.children[next] as HTMLButtonElement | undefined)?.focus();
  }

  return (
    <div className="fh-details">
      <TypeField seed={7} variant="note" copy={activeCopy} />
      <div className="fh-tabs" role="tablist" aria-label="Buyback rules" ref={buttons}>
        {tabs.map((tab, index) => (
          <button type="button" key={tab.id} id={`fh-tab-${tab.id}`} role="tab" aria-selected={active === tab.id}
            aria-controls={`fh-panel-${tab.id}`} tabIndex={active === tab.id ? 0 : -1} onClick={() => setActive(tab.id)} onKeyDown={(event) => move(event, index)}>
            {tab.name}
          </button>
        ))}
      </div>
      {tabs.map(({ id }) => (
        <div className="fh-tab-content" key={id} id={`fh-panel-${id}`} role="tabpanel" aria-labelledby={`fh-tab-${id}`} hidden={active !== id} tabIndex={0}>
          {notes[id].map(([label, text]) => <p key={label}><strong>{label}.</strong> {text}</p>)}
        </div>
      ))}
    </div>
  );
}
