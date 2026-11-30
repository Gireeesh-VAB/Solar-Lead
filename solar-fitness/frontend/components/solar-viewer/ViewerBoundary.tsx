"use client";

import { Component, type ReactNode } from "react";

/** If the 3D viewer crashes (or its code fails to load), show `fallback`. */
export class ViewerBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error("The 3D viewer failed; showing the older view.", error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
