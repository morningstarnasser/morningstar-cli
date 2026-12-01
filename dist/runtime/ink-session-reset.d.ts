/** Ink 5's public clear() leaves its Static replay cache intact. Validate the
 * installed renderer before deletion, then reset that cache alongside our mirror.
 * Kept in one adapter so an incompatible Ink upgrade fails before data is erased. */
export declare function prepareInkSessionReset(stdout?: NodeJS.WriteStream & {
    fd: 1;
}): Promise<() => void>;
//# sourceMappingURL=ink-session-reset.d.ts.map