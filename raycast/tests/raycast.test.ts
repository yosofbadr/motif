import { showToast } from "@raycast/api";
import { describe, expect, it, vi } from "vitest";
import { MotifError } from "../src/lib/cli";
import { EngineNotFoundError } from "../src/lib/engine";
import { pickMarkdown } from "../src/lib/shortlists";
import { withToast } from "../src/lib/toast";
import type { Shortlist, ShortlistItem } from "../src/lib/types";

// The real module exists only inside Raycast.
vi.mock("@raycast/api", () => ({
  Color: {},
  LaunchType: {},
  Toast: { Style: { Animated: "animated", Failure: "failure", Success: "success" } },
  open: vi.fn(),
  openExtensionPreferences: vi.fn(),
  showToast: vi.fn(async (options: object) => ({ ...options, hide: vi.fn() })),
}));
vi.mock("@raycast/utils", () => ({}));

/** The toast as it is after `error` was thrown behind it. */
async function toastFor(error: Error) {
  await withToast("Opening Motif", "Could not open Motif", () => Promise.reject(error));
  return vi.mocked(showToast).mock.results.at(-1)!.value;
}

describe("withToast", () => {
  it("offers the way to fix an engine that cannot be found", async () => {
    const missing = await toastFor(new EngineNotFoundError("Cannot find the motif command."));
    expect(missing.primaryAction.title).toBe("Open Install Guide");
    const misconfigured = await toastFor(new EngineNotFoundError("Not a command: /gone", true));
    expect(misconfigured.primaryAction.title).toBe("Open Extension Preferences");
  });

  it("shows motif's own advice for its other failures", async () => {
    const toast = await toastFor(new MotifError("No shortlist #9.", "Run `motif shortlist list`.", "NOT_FOUND"));
    expect(toast).toMatchObject({ style: "failure", message: "No shortlist #9. Run `motif shortlist list`." });
    expect(toast.primaryAction).toBeUndefined();
  });
});

describe("pickMarkdown", () => {
  it("shows what the agent wrote as text, not as Markdown", () => {
    const picture = "![](https://example.com/x.png)";
    const item = (position: number): ShortlistItem => ({
      position,
      componentId: `ui/${position}`,
      name: picture,
      library: picture,
      description: null,
      framework: "react",
      license: "MIT",
      licenseRestricted: false,
      engines: [],
      upstreamUrl: null,
      preview: null,
      poster: null,
      reason: picture,
      available: true,
    });
    const pick: Shortlist = {
      id: 1,
      task: picture,
      createdBy: "agent",
      origin: "agent-choice",
      status: "picked",
      pickedComponentId: "ui/1",
      decidedBy: "user",
      note: picture,
      agent: "claude-code",
      project: null,
      createdAt: "2026-01-01T00:00:00Z",
      decidedAt: null,
      items: [item(1), item(2)],
    };
    const markdown = pickMarkdown(pick);
    expect(markdown).toContain("**Task:**");
    expect(markdown).not.toContain("![");
  });
});
