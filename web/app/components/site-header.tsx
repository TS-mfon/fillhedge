import Link from "next/link";

type Route = "home" | "app" | "maker" | "architecture" | "evidence";

const pages = [
  { route: "app", href: "/app", label: "Demo" },
  { route: "maker", href: "/maker", label: "Maker" },
  { route: "architecture", href: "/architecture", label: "Architecture" },
  { route: "evidence", href: "/evidence", label: "Evidence" },
] as const;

export function SiteHeader({ current }: { current: Route }) {
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="fh-header">
        <div className="fh-header-inner">
          <Link href="/" className="fh-wordmark" aria-label="FillHedge home" aria-current={current === "home" ? "page" : undefined}>
            <span className="fh-wordmark-symbol" aria-hidden="true"><i /><i /></span>
            FillHedge<span className="fh-wordmark-period" aria-hidden="true">.</span>
          </Link>
          <nav aria-label="Main navigation">
            {pages.map(({ route, href, label }) => (
              <Link key={route} href={href} aria-current={current === route ? "page" : undefined}>{label}</Link>
            ))}
          </nav>
          <Link className="fh-header-action" href={current === "app" ? "/evidence" : "/app"}>
            {current === "app" ? "Look up a fill" : "Launch desk"}<span aria-hidden="true">↗</span>
          </Link>
        </div>
      </header>
    </>
  );
}
