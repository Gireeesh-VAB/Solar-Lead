import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

/**
 * React Router's <Navigate replace>, but it acts only while the real address
 * is one this screen owns (`when`).
 *
 * Ionic keeps earlier screens mounted (hidden) and re-renders them on every
 * move, and a plain <Navigate> fires on EVERY render. A redirect left in a
 * hidden screen (e.g. "a vendor is in the customer area -> vendor home" from
 * an earlier customer session) would then fire again on the next tap and drag
 * the user back. The address bar is read directly: a hidden screen's own
 * router location is its old one.
 */
export function SafeNavigate({ to, when }: { to: string; when: (pathname: string) => boolean }) {
  const navigate = useNavigate();
  useEffect(() => {
    const here = window.location.pathname;
    if (here !== to && when(here)) navigate(to, { replace: true });
  });
  return null;
}

/** Which top-level area an address belongs to (see App.tsx's routes). */
export const isPublicPath = (p: string) => p === "/login" || p === "/signup";
export const isVendorPath = (p: string) => p === "/vendor" || p.startsWith("/vendor/");
export const isCustomerPath = (p: string) => !isPublicPath(p) && !isVendorPath(p);
