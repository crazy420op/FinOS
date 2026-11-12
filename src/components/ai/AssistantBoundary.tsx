"use client";

import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export class AssistantBoundary extends Component<{ children: ReactNode; onDisable: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <div role="alert" className="rounded-lg border bg-card p-4 text-sm">
      <p>The assistant could not load. Your financial workspace remains available.</p>
      <Button className="mt-3" variant="outline" size="sm" onClick={this.props.onDisable}>Continue without assistant</Button>
    </div>;
    return this.props.children;
  }
}
