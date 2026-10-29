import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineNotFoundError, findEngine } from "../src/lib/engine";

let home: string;

beforeEach(() => {
  // macOS's temporary folder is a symlink, and engines are reported by their real path.
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "motif-raycast-")));
});

afterEach(() => fs.rmSync(home, { recursive: true }));

function write(name: string, content: string, mode = 0o755): string {
  const file = path.join(home, name);
  fs.writeFileSync(file, content, { mode });
  return file;
}

const nodeScript = (name: string) => write(name, "#!/usr/bin/env node\n");

function memory(remembered?: string) {
  return { get: vi.fn(async () => remembered), set: vi.fn(async () => {}) };
}

const nowhere = async () => null;

describe("findEngine", () => {
  it("prefers the configured command over engine.json", async () => {
    const configured = nodeScript("configured");
    write("engine.json", JSON.stringify({ node: process.execPath, bin: nodeScript("bin.js") }));
    const engine = await findEngine({ configured, home, memory: memory(), locate: nowhere });
    expect(engine).toEqual({ file: process.execPath, args: [configured] });
  });

  it("reports a configured command that does not exist instead of using another", async () => {
    write("engine.json", JSON.stringify({ node: process.execPath, bin: nodeScript("bin.js") }));
    const search = findEngine({ configured: path.join(home, "gone"), home, memory: memory(), locate: nowhere });
    await expect(search).rejects.toThrow(EngineNotFoundError);
    await expect(search).rejects.toMatchObject({ misconfigured: true });
  });

  it("runs engine.json's script with its Node, without asking the shell", async () => {
    const node = write("node", "");
    const bin = write("bin.js", "", 0o644);
    write("engine.json", JSON.stringify({ node, bin, version: "0.1.0" }));
    const locate = vi.fn(nowhere);
    expect(await findEngine({ home, memory: memory(), locate })).toEqual({ file: node, args: [bin] });
    expect(locate).not.toHaveBeenCalled();
  });

  it("falls back to its own Node when engine.json's is gone", async () => {
    const bin = nodeScript("bin.js");
    write("engine.json", JSON.stringify({ node: path.join(home, "old-node"), bin }));
    expect(await findEngine({ home, memory: memory(), locate: nowhere })).toEqual({
      file: process.execPath,
      args: [bin],
    });
  });

  it.each([
    ["names a script that is gone", JSON.stringify({ node: process.execPath, bin: "/gone/bin.js" })],
    ["is not valid JSON", "{"],
  ])("asks the machine when engine.json %s, and remembers the answer", async (_, content) => {
    write("engine.json", content);
    const located = nodeScript("motif");
    const remembering = memory();
    const engine = await findEngine({ home, memory: remembering, locate: async () => located });
    expect(engine).toEqual({ file: process.execPath, args: [located] });
    expect(remembering.set).toHaveBeenCalledWith(located);
  });

  it("follows npm's symlink, and runs a compiled command directly", async () => {
    const binary = write("motif-binary", "\x7fELF");
    const link = path.join(home, "motif");
    fs.symlinkSync(binary, link);
    expect(await findEngine({ home, memory: memory(link), locate: nowhere })).toEqual({ file: binary, args: [] });
  });

  it("looks again when the remembered command is gone, and says so when there is none", async () => {
    const search = findEngine({ home, memory: memory("/gone/motif"), locate: nowhere });
    await expect(search).rejects.toThrow("Cannot find the motif command.");
    await expect(search).rejects.toMatchObject({ misconfigured: false });
  });
});
