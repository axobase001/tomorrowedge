import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("atomic persistence writes", () => {
  afterEach(() => {
    vi.doUnmock("node:fs/promises");
    vi.resetModules();
  });

  it("replaces an existing file through an atomic temp-file rename", async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), "tedge-atomic-write-"));
    try {
      const target = path.join(cwd, "state.json");
      await writeFile(target, "previous", "utf8");
      const { writeFileAtomic } = await import("../../src/core/persistence/atomicWrite.js");

      await writeFileAtomic(target, "next");

      expect(await readFile(target, "utf8")).toBe("next");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("keeps the previous file when the atomic rename fails", async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), "tedge-atomic-write-fail-"));
    try {
      const target = path.join(cwd, "state.json");
      await writeFile(target, "previous", "utf8");
      vi.resetModules();
      vi.doMock("node:fs/promises", async () => {
        const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
        return {
          ...actual,
          rename: vi.fn(async () => {
            throw new Error("simulated rename failure");
          })
        };
      });
      const { writeFileAtomic } = await import("../../src/core/persistence/atomicWrite.js");

      await expect(writeFileAtomic(target, "next")).rejects.toThrow("simulated rename failure");

      expect(await readFile(target, "utf8")).toBe("previous");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("ignores unsupported directory fsync errors such as EPERM on Windows", async () => {
    const cwd = await mkdtemp(path.join(os.tmpdir(), "tedge-atomic-write-dirsync-"));
    try {
      const target = path.join(cwd, "state.json");
      vi.resetModules();
      vi.doMock("node:fs/promises", async () => {
        const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
        return {
          ...actual,
          open: vi.fn(async (filePath: Parameters<typeof actual.open>[0], flags?: Parameters<typeof actual.open>[1], mode?: Parameters<typeof actual.open>[2]) => {
            if (flags === "r" && path.resolve(String(filePath)) === path.resolve(cwd)) {
              const err = Object.assign(new Error("EPERM: operation not permitted, fsync"), { code: "EPERM" });
              return {
                sync: vi.fn(async () => {
                  throw err;
                }),
                close: vi.fn(async () => undefined)
              } as unknown as Awaited<ReturnType<typeof actual.open>>;
            }
            return actual.open(filePath, flags, mode);
          })
        };
      });
      const { writeFileAtomic } = await import("../../src/core/persistence/atomicWrite.js");

      await expect(writeFileAtomic(target, "windows-safe")).resolves.toBeUndefined();
      expect(await readFile(target, "utf8")).toBe("windows-safe");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
