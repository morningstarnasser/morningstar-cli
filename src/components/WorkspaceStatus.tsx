import React, { useEffect, useState } from "react";
import { Box, Text } from "ink";
import stringWidth from "string-width";
import { useTerminalColumns } from "../hooks/useTerminalColumns.js";
import { useTheme } from "../hooks/useTheme.js";
import { fitCells } from "../runtime/terminal-workspace.js";
import { diffLabel, readWorkspaceDiff, sessionDuration, workspaceName, type WorkspaceDiff } from "../runtime/workspace-status.js";

/** Only this small component ticks; unchanged Git results never trigger a redraw. */
export function WorkspaceStatus({ cwd, sessionStart }: { cwd: string; sessionStart: number }) {
  const colors = useTheme(), columns = useTerminalColumns();
  const [elapsed, setElapsed] = useState(() => sessionDuration(sessionStart));
  const [snapshot, setSnapshot] = useState<{ cwd: string; diff: WorkspaceDiff }>({ cwd, diff: { kind: "loading" } });
  useEffect(() => {
    setElapsed(sessionDuration(sessionStart));
    const timer = setInterval(() => setElapsed(sessionDuration(sessionStart)), 1000);
    return () => clearInterval(timer);
  }, [sessionStart]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      const diff = await readWorkspaceDiff(cwd, controller.signal);
      if (controller.signal.aborted) return;
      setSnapshot(old => old.cwd === cwd && JSON.stringify(old.diff) === JSON.stringify(diff) ? old : { cwd, diff });
      timer = setTimeout(refresh, 5000);
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [cwd]);
  const diff: WorkspaceDiff = snapshot.cwd === cwd ? snapshot.diff : { kind: "loading" };
  const available = Math.max(1, columns - 2), tail = ` │ ${diffLabel(diff)} │ ⏳ ${elapsed}`;
  const split = stringWidth(tail) + 7 > available;
  const name = workspaceName(cwd), room = Math.max(1, available - 3 - (split ? 0 : stringWidth(tail)));
  const folder = stringWidth(name) > room ? fitCells(name, room - 1) + "…" : name;
  const counts = diff.kind === "ready" ? <>
    <Text color={colors.success}>+{diff.added}</Text><Text> </Text><Text color={colors.error}>-{diff.removed}</Text>
    {diff.binary ? <Text color={colors.info}> · {diff.binary} bin</Text> : null}
  </> : <Text color={colors.info}>{diffLabel(diff)}</Text>;
  const clock = <Text color={colors.info}>⏳ {elapsed}</Text>;
  return <Box flexDirection="column">
    <Text wrap="truncate-end"><Text color={colors.accent}>📁 {folder}</Text>{!split ? <><Text color={colors.dim}> │ </Text>{counts}<Text color={colors.dim}> │ </Text>{clock}</> : null}</Text>
    {split ? <Text>{counts}<Text color={colors.dim}> │ </Text>{clock}</Text> : null}
  </Box>;
}
