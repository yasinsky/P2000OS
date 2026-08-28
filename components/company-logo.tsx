"use client";

import { useState } from "react";

export function CompanyLogo({
  name,
  logoUrl,
  size = "compact",
}: {
  name: string;
  logoUrl: string | null;
  size?: "compact" | "large";
}) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`ci-company-logo ci-company-logo--${size}`} aria-hidden="true">
      {logoUrl && !failed ? (
        // External logos are intentionally rendered unproxied after server-side URL
        // validation so arbitrary organisation domains do not enter a build-time allowlist.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{name.slice(0, 2).toUpperCase()}</span>
      )}
    </span>
  );
}
