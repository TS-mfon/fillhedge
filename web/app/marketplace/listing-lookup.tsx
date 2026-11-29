"use client";

import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { readListingLink } from "./listing-model";
import styles from "./marketplace.module.css";

export function ListingLookup() {
  const router = useRouter();
  const id = useId();
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);

  function openListing(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const link = readListingLink(value, window.location.origin);
    if (!link) {
      setInvalid(true);
      return;
    }
    router.push(link);
  }

  return (
    <form className={styles.form} onSubmit={openListing} noValidate>
      <label className={styles.field}>
        <span>Maker address or listing link</span>
        <input type="text" placeholder="0x…" value={value} spellCheck={false} autoComplete="off" maxLength={300}
          aria-invalid={invalid} aria-describedby={invalid ? id : undefined}
          onChange={(event) => { setValue(event.target.value); setInvalid(false); }} />
      </label>
      {invalid ? <p id={id} className="action-feedback error" role="alert">Enter a valid maker address or a listing link from FillHedge.</p> : null}
      <button className="primary-button" type="submit">Open listing</button>
    </form>
  );
}
