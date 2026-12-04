import { readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";

export const DERIVED_BUDGET = 5 * 1024 * 1024 * 1024;
const directories = dataDir => [join(dataDir, "preview-cache"), join(dataDir, "derived", "covers")];
let protectedPaths = () => new Set();

export function setDerivedProtector(reader) { protectedPaths = reader; }

export async function derivedUsage(dataDir) {
    const files = [];
    for (const dir of directories(dataDir)) {
        for (const name of await readdir(dir).catch(() => [])) {
            const path = join(dir, name);
            const info = await stat(path).catch(() => null);
            if (info?.isFile()) files.push({ path, size: info.size, mtime: info.mtimeMs });
        }
    }
    return files;
}

export async function trimDerived(dataDir, extraProtected = new Set()) {
    const keep = new Set([...protectedPaths(), ...extraProtected]);
    const files = await derivedUsage(dataDir);
    let total = files.reduce((sum, file) => sum + file.size, 0);
    for (const file of files.sort((a, b) => a.mtime - b.mtime)) {
        if (total <= DERIVED_BUDGET) break;
        if (keep.has(file.path)) continue;
        await unlink(file.path).catch(() => {});
        total -= file.size;
    }
    return Math.max(0, total);
}
