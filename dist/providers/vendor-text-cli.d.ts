import { type CliExecutable } from "../cli-provider-discovery.js";
import type { Message } from "../types.js";
import type { StreamToken } from "../providers.js";
export interface VendorInvocation {
    args: string[];
    input: string;
    env: NodeJS.ProcessEnv;
}
/** Each invocation has a fresh workspace; never load project hooks/config. */
export declare function prepareVendorInvocation(provider: string, model: string, messages: Message[], root: string, env?: NodeJS.ProcessEnv): VendorInvocation;
/** Parse protocols incrementally; final summaries never duplicate streamed text. */
export declare function vendorEventParser(provider: string): (line: string) => StreamToken[];
export declare function vendorTextCliStream(provider: string, model: string, messages: Message[], signal?: AbortSignal): AsyncGenerator<StreamToken>;
export declare function runVendor(exe: CliExecutable, invocation: VendorInvocation, root: string, provider: string, signal?: AbortSignal): AsyncGenerator<StreamToken>;
//# sourceMappingURL=vendor-text-cli.d.ts.map