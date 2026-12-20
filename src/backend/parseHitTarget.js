/**
 * Extracts the target of `!reindeer hit <target>` from the split chat args
 * (args[0] = "!reindeer", args[1] = "hit"). Leading "@" is stripped.
 * Returns null when no target is given.
 */
export function parseHitTarget(args) {
    const raw = args[2];
    if (!raw) return null;
    const target = raw.replace(/^@+/, '');
    return target || null;
}
