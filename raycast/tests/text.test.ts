import { describe, expect, it } from "vitest";
import {
  ALL,
  FAVOURITES,
  categoryTitle,
  filterArgs,
  filterFor,
  filterForFramework,
  filterLibrary,
  isOffered,
} from "../src/lib/filters";
import { mixesFrameworks } from "../src/lib/frameworks";
import { licenceInstruction, licenceSummary } from "../src/lib/licence";
import { componentLink, searchLink } from "../src/lib/links";
import { agentPrompt, codeBlock, plain, sourceText } from "../src/lib/prompt";
import type { Card } from "../src/lib/types";

const card: Card = {
  id: "react-bits/tilted-card",
  name: "TiltedCard",
  library: "react-bits",
  description: null,
  framework: "react",
  license: "MIT",
  licenseRestricted: false,
  engines: [],
  upstreamUrl: "https://github.com/DavidHDev/react-bits",
  preview: null,
  poster: null,
  available: true,
};
const source = { licenseGuidance: "", files: [{ label: "Card.tsx", content: "a" }, { label: "logo.png" }] };

describe("links", () => {
  it("keeps the slash in a component id and escapes the rest", () => {
    expect(componentLink("react-bits/tilted-card")).toBe("motif://component/react-bits/tilted-card");
    expect(componentLink("ui/what? #1")).toBe("motif://component/ui/what%3F%20%231");
  });

  it("carries the query and the library of a search", () => {
    expect(searchLink("3d & tilt")).toBe("motif://search?q=3d%20%26%20tilt");
    expect(searchLink("tabs", "magicui")).toBe("motif://search?q=tabs&library=magicui");
  });
});

describe("licence", () => {
  it.each([
    [{ license: null, licenseRestricted: false }, "reference only"],
    [{ license: "MIT + Commons Clause", licenseRestricted: true }, "heck its terms"],
    [{ license: "MIT", licenseRestricted: false }, "notice"],
  ])("tells people and agents the same about %j", (licensed, advice) => {
    expect(licenceSummary(licensed)).toContain(advice);
    expect(licenceInstruction(licensed)).toContain(advice);
  });
});

describe("prompt", () => {
  it("points the agent to motif when it carries no source", () => {
    const prompt = agentPrompt(card);
    expect(prompt).toContain("motif source react-bits/tilted-card");
    expect(prompt).toContain("Licence: MIT.");
  });

  it("carries the files that have content", () => {
    const prompt = agentPrompt(card, source);
    expect(prompt).toContain("Card.tsx:\n```tsx\na\n```");
    expect(prompt).toContain("third-party code");
    expect(prompt).not.toContain("logo.png");
  });

  it("warns the agent when the source is cut short", () => {
    const cut = { ...source, files: [{ label: "Card.tsx", content: "a", truncated: true }] };
    expect(agentPrompt(card, cut)).toContain("cut short");
    expect(agentPrompt(card, source)).not.toContain("cut short");
  });

  it("keeps a picture in someone else's text from loading", () => {
    expect(plain("![x](https://example.com/x.png)")).toBe("\\!\\[x\\](https://example.com/x.png)");
  });

  it("fences code so that the code cannot close the fence", () => {
    expect(codeBlock("````", "md")).toBe("`````md\n````\n`````");
  });

  it("labels files only when there are several", () => {
    expect(sourceText(source)).toBe("a");
    const files = [...source.files, { label: "card.css", content: "b" }];
    expect(sourceText({ ...source, files })).toBe("// Card.tsx\na\n\n// card.css\nb");
  });
});

describe("filters", () => {
  const counts = {
    sources: [{ id: "magicui", name: "Magic UI", count: 2 }],
    categories: [{ sourceId: "magicui", category: "data-display", count: 2 }],
  };

  it("turns a dropdown value into search arguments", () => {
    expect(filterArgs(ALL)).toEqual([]);
    expect(filterArgs(FAVOURITES)).toEqual(["--favourites"]);
    expect(filterArgs(filterFor("magicui", "text"))).toEqual(["--library", "magicui", "--category", "text"]);
    expect(filterArgs(filterFor("", "text"))).toEqual(["--category", "text"]);
    expect(filterArgs(filterForFramework("vue"))).toEqual(["--framework", "vue"]);
  });

  it("knows the library of a filter", () => {
    expect(filterLibrary(filterFor("magicui", "text"))).toBe("magicui");
    expect(filterLibrary(filterFor("", "text"))).toBeUndefined();
    expect(filterLibrary(ALL)).toBeUndefined();
  });

  it("does not offer a library that is gone", () => {
    expect(isOffered(filterFor("magicui"), counts)).toBe(true);
    expect(isOffered(filterFor("", "data-display"), counts)).toBe(true);
    expect(isOffered(filterFor("react-bits"), counts)).toBe(false);
  });

  it("offers frameworks only when there are several", () => {
    const vue = filterForFramework("vue");
    const only = [{ framework: "vue", count: 1 }];
    expect(isOffered(vue, { ...counts, frameworks: [{ framework: "react", count: 2 }, ...only] })).toBe(true);
    expect(isOffered(vue, { ...counts, frameworks: only })).toBe(false);
    expect(isOffered(vue, counts)).toBe(false);
    expect(filterLibrary(vue)).toBeUndefined();
  });

  it("titles categories", () => {
    expect(categoryTitle("background")).toBe("Backgrounds");
    expect(categoryTitle("data-display")).toBe("Data Display");
  });
});

describe("frameworks", () => {
  it("tells apart a list with several, and leaves a list with one alone", () => {
    expect(mixesFrameworks([{ framework: "react" }, { framework: "vue" }])).toBe(true);
    expect(mixesFrameworks([{ framework: "vue" }, { framework: "vue" }])).toBe(false);
    expect(mixesFrameworks([])).toBe(false);
  });
});
