import type { SessionController } from "../session-controller.js";
export declare function SessionPicker({ sessions, onSelect, onClose, deleting, currentId }: {
    sessions: ReturnType<SessionController["list"]>;
    onSelect: (id: string) => void;
    onClose: () => void;
    deleting?: boolean;
    currentId?: string;
}): import("react/jsx-runtime").JSX.Element;
//# sourceMappingURL=SessionPicker.d.ts.map