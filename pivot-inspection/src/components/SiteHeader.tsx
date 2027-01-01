import { Link } from "@tanstack/react-router";

import { AccountControl } from "@/components/AccountControl";
import { BrandMark } from "@/components/BrandMark";

/** Header of the landing page and My History. The workspace keeps its own toolbar. */
export function SiteHeader() {
  return (
    <header className="site-head">
      <Link to="/" className="brand" aria-label="PIVOT home">
        <BrandMark />
        <strong>PIVOT</strong>
      </Link>
      <nav aria-label="Main">
        <Link to="/" activeOptions={{ exact: true }} activeProps={{ className: "on" }}>Overview</Link>
        <Link to="/workspace" activeProps={{ className: "on" }}>Workspace</Link>
        <Link to="/history" activeProps={{ className: "on" }}>My History</Link>
      </nav>
      <div className="site-head-end">
        <AccountControl />
      </div>
    </header>
  );
}
