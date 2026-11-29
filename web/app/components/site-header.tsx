import Link from "next/link";

type Route = "home" | "app" | "maker" | "marketplace" | "activity" | "architecture" | "evidence";

const pages = [
  { route: "home", href: "/", label: "Home" },
  { route: "marketplace", href: "/marketplace", label: "Marketplace" },
  { route: "maker", href: "/maker", label: "Maker Dashboard" },
  { route: "activity", href: "/activity", label: "Activity" },
  { route: "architecture", href: "/architecture", label: "How it works" },
] as const;

export function SiteHeader({ current }: { current: Route }) {
  const action = current === "app"
    ? { href: "/activity", label: "Check a past sale" }
    : { href: "/app", label: "Try the demo" };
  const navigation = pages.map(({ route, href, label }) => (
    <Link key={route} href={href} aria-current={current === route ? "page" : undefined}>{label}</Link>
  ));

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="fh-header">
        <div className="fh-header-inner">
          <Link href="/" className="fh-wordmark" aria-label="FillHedge home">
            <span className="fh-wordmark-symbol" aria-hidden="true"><i /><i /></span>
            FillHedge<span className="fh-wordmark-period" aria-hidden="true">.</span>
          </Link>
          <nav className="fh-nav-desktop" aria-label="Main navigation">{navigation}</nav>
          <Link className="fh-header-action" href={action.href}>
            {action.label}<span aria-hidden="true">↗</span>
          </Link>
          <details className="fh-nav-mobile">
            <summary>Menu</summary>
            <nav aria-label="Main navigation">
              {navigation}
              <Link href={action.href}>{action.label}</Link>
            </nav>
          </details>
        </div>
      </header>
    </>
  );
}
