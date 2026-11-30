import { jsxs as _jsxs, jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { Box, Text } from "ink";
import stringWidth from "string-width";
import { useTerminalColumns } from "../hooks/useTerminalColumns.js";
import { useTheme } from "../hooks/useTheme.js";
import { fitCells } from "../runtime/terminal-workspace.js";
import { diffLabel, readWorkspaceDiff, sessionDuration, workspaceName } from "../runtime/workspace-status.js";
/** Only this small component ticks; unchanged Git results never trigger a redraw. */
export function WorkspaceStatus({ cwd, sessionStart }) {
    const colors = useTheme(), columns = useTerminalColumns();
    const [elapsed, setElapsed] = useState(() => sessionDuration(sessionStart));
    const [snapshot, setSnapshot] = useState({ cwd, diff: { kind: "loading" } });
    useEffect(() => {
        setElapsed(sessionDuration(sessionStart));
        const timer = setInterval(() => setElapsed(sessionDuration(sessionStart)), 1000);
        return () => clearInterval(timer);
    }, [sessionStart]);
    useEffect(() => {
        const controller = new AbortController();
        let timer;
        const refresh = async () => {
            const diff = await readWorkspaceDiff(cwd, controller.signal);
            if (controller.signal.aborted)
                return;
            setSnapshot(old => old.cwd === cwd && JSON.stringify(old.diff) === JSON.stringify(diff) ? old : { cwd, diff });
            timer = setTimeout(refresh, 5000);
        };
        void refresh();
        return () => { controller.abort(); clearTimeout(timer); };
    }, [cwd]);
    const diff = snapshot.cwd === cwd ? snapshot.diff : { kind: "loading" };
    const available = Math.max(1, columns - 2), tail = ` │ ${diffLabel(diff)} │ ⏳ ${elapsed}`;
    const split = stringWidth(tail) + 7 > available;
    const name = workspaceName(cwd), room = Math.max(1, available - 3 - (split ? 0 : stringWidth(tail)));
    const folder = stringWidth(name) > room ? fitCells(name, room - 1) + "…" : name;
    const counts = diff.kind === "ready" ? _jsxs(_Fragment, { children: [_jsxs(Text, { color: colors.success, children: ["+", diff.added] }), _jsx(Text, { children: " " }), _jsxs(Text, { color: colors.error, children: ["-", diff.removed] }), diff.binary ? _jsxs(Text, { color: colors.info, children: [" \u00B7 ", diff.binary, " bin"] }) : null] }) : _jsx(Text, { color: colors.info, children: diffLabel(diff) });
    const clock = _jsxs(Text, { color: colors.info, children: ["\u23F3 ", elapsed] });
    return _jsxs(Box, { flexDirection: "column", children: [_jsxs(Text, { wrap: "truncate-end", children: [_jsxs(Text, { color: colors.accent, children: ["\uD83D\uDCC1 ", folder] }), !split ? _jsxs(_Fragment, { children: [_jsx(Text, { color: colors.dim, children: " \u2502 " }), counts, _jsx(Text, { color: colors.dim, children: " \u2502 " }), clock] }) : null] }), split ? _jsxs(Text, { children: [counts, _jsx(Text, { color: colors.dim, children: " \u2502 " }), clock] }) : null] });
}
//# sourceMappingURL=WorkspaceStatus.js.map