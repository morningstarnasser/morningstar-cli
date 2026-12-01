export interface DeleteTarget {
    id: string;
    name: string;
    project: string;
    savedAt: string;
    memory: boolean;
    current: boolean;
}
export declare function DeleteSessionDialog({ target, current, busy, error, onConfirm, onCancel }: {
    target: DeleteTarget;
    current: boolean;
    busy: boolean;
    error?: string;
    onConfirm: () => void;
    onCancel: () => void;
}): import("react/jsx-runtime").JSX.Element;
//# sourceMappingURL=DeleteSessionDialog.d.ts.map