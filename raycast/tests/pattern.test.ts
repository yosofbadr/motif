import { describe, expect, it } from "vitest";
import { DYES, dyeFor, flips, fnv1a, patternImage, patternSvg } from "../src/lib/pattern";

describe("fnv1a", () => {
  it.each([
    ["", 0x811c9dc5],
    ["a", 0xe40c292c],
    ["foobar", 0xbf9cf968],
  ])("matches the reference vector for %j", (text, hash) => {
    expect(fnv1a(text)).toBe(hash);
  });
});

describe("pattern", () => {
  it("turns the same cells as Motif.app for the same id", () => {
    const rows = flips("react-bits/tilted-card")
      .map((flip) => (flip ? "1" : "0"))
      .join("")
      .match(/.{8}/g);
    expect(rows).toEqual(["00011001", "10110111", "10001110", "01100000", "01000011"]);
  });

  it("trims 8 by 5 cells evenly to 16:9", () => {
    const svg = patternSvg("magicui/marquee", "#3D4FA0");
    expect(svg).toContain('viewBox="0 0.25 8 4.5"');
    expect(svg.match(/M/g)).toHaveLength(8 * 5 * 2);
  });

  it("draws light and dark tiles in the dye's two colours", () => {
    const { light, dark } = patternImage("magicui/marquee", DYES[1]);
    const decode = (uri: string) => Buffer.from(uri.split(",")[1], "base64").toString();
    expect(decode(light)).toContain("#A63A50");
    expect(decode(dark)).toContain("#EE8A9C");
  });
});

describe("dyeFor", () => {
  it("uses the assigned dye", () => {
    expect(dyeFor("magicui", "weld").name).toBe("weld");
  });

  it("hashes the source id when the dye is missing or unknown", () => {
    const hashed = DYES[fnv1a("magicui") % DYES.length];
    expect(dyeFor("magicui")).toBe(hashed);
    expect(dyeFor("magicui", "mauve")).toBe(hashed);
  });
});
