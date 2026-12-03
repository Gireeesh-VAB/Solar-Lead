// Stand-in for Next.js's `next/link` so screens copied from the website keep
// their imports. `import Link from "next/link"` resolves here (vite.config.ts
// and tsconfig.json map the name). It renders a React Router link, which the
// Ionic router follows.
import { forwardRef, type AnchorHTMLAttributes, type ReactNode } from "react";
import { Link as RouterLink } from "react-router-dom";

type Href = string | { pathname?: string; query?: Record<string, string | number | boolean> };

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: Href;
  replace?: boolean;
  /** Next.js only; ignored. */
  prefetch?: boolean | null;
  /** Next.js only; ignored. */
  scroll?: boolean;
  children?: ReactNode;
}

export function toPath(href: Href): string {
  if (typeof href === "string") return href;
  const query = href.query
    ? "?" + new URLSearchParams(Object.entries(href.query).map(([k, v]) => [k, String(v)])).toString()
    : "";
  return `${href.pathname ?? ""}${query}`;
}

const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, replace, prefetch: _prefetch, scroll: _scroll, ...rest },
  ref
) {
  const path = toPath(href);
  // Outside links (mailto:, tel:, https://...) stay ordinary links.
  if (/^[a-z][a-z0-9+.-]*:/i.test(path)) return <a ref={ref} href={path} {...rest} />;
  return <RouterLink ref={ref} to={path} replace={replace} {...rest} />;
});

export default Link;
