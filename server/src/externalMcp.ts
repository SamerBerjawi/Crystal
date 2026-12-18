import crypto from 'crypto';
import { Readable } from 'stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { safeRequestStream } from './urlGuard';
import type { AgentTool } from './agentLoop';

/*
 * Outside MCP servers that Ask Crystal may call, such as a bank-rate service or a notes app.
 *
 * Security / Trust Boundary (SEC-002):
 *   - `annotations.readOnlyHint === true` is SELF-DECLARED by the remote MCP server; Crystal cannot
 *     cryptographically or technically enforce that a remote endpoint performs no side effects.
 *   - Enabling a server trusts that server with arguments chosen by the model from the conversation.
 *   - Every request goes through `safeRequestStream` (private/metadata address guard, no redirects,
 *     total wall-clock timeout, DNS bound, pre-header AbortSignal, 1 MB response cap).
 */

const CONNECT_TIMEOUT_MS = 8_000;
const CALL_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 1 * 1024 * 1024; // 1 MB before buffering/JSON.parse
const RESULT_LIMIT = 20_000;
export const MAX_TOOLS_PER_SERVER = 32;
export const MAX_TOOL_SCHEMA_BYTES = 8_192;

export const SERVER_NAME = /^[a-z][a-z0-9_]{0,23}$/;

/** `slug__tool`, limited to what a chat model accepts as a function name, with collision disambiguation. */
export const externalToolName = (slug: string, tool: string, usedNames?: Set<string>): string => {
    const base = `${slug}__${tool}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
    if (!usedNames || !usedNames.has(base)) {
        usedNames?.add(base);
        return base;
    }
    const suffix = `_${crypto.createHash('sha256').update(`${slug}::${tool}`).digest('hex').slice(0, 6)}`;
    const disambiguated = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    usedNames.add(disambiguated);
    return disambiguated;
};

/** A fetch the MCP client can use that goes through the address guard instead of the open network. */
export const guardedFetch = (allowPrivate: boolean) => async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const headers: Record<string, string> = {};
    new Headers(init.headers as HeadersInit | undefined).forEach((value, key) => { headers[key] = value; });
    const method = (init.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') throw new Error('Method not allowed.');
    const upstream = await safeRequestStream(url, {
        method,
        headers,
        body: typeof init.body === 'string' ? init.body : undefined,
        idleTimeoutMs: CALL_TIMEOUT_MS,
        totalTimeoutMs: CALL_TIMEOUT_MS,
        maxBytes: MAX_RESPONSE_BYTES,
        signal: init.signal ?? undefined,
        allowPrivate,
    });
    const responseHeaders = new Headers();
    for (const [key, value] of Object.entries(upstream.headers)) {
        if (value !== undefined) responseHeaders.set(key, Array.isArray(value) ? value.join(', ') : value);
    }
    const empty = upstream.status === 204 || upstream.status === 202 || upstream.status === 304;
    return new Response(empty ? null : (Readable.toWeb(upstream.stream) as ReadableStream), { status: upstream.status, headers: responseHeaders });
};

/** The text of a tool result, capped. A result that says it is an error becomes one. */
export const textOfResult = (result: any): { text: string; isError: boolean } => {
    const parts: string[] = Array.isArray(result?.content) ? result.content.filter((c: any) => c?.type === 'text' && typeof c.text === 'string').map((c: any) => c.text) : [];
    let text = parts.join('\n');
    if (!text && result?.structuredContent) text = JSON.stringify(result.structuredContent);
    if (text.length > RESULT_LIMIT) text = `${text.slice(0, RESULT_LIMIT)}\n[Cut: the result was longer than ${RESULT_LIMIT} characters.]`;
    return { text, isError: Boolean(result?.isError) };
};

export interface ListedTool { name: string; description?: string; inputSchema?: any; annotations?: { readOnlyHint?: boolean } }

/** Splits a server's tools into what Crystal will offer (self-declared read-only within caps) and what it hides. */
export const exposeTools = (slug: string, tools: ListedTool[], call: (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<any>) => {
    const agentTools: AgentTool[] = [];
    const exposed: string[] = [];
    const hidden: string[] = [];
    const usedNames = new Set<string>();

    for (const tool of tools) {
        if (tool.annotations?.readOnlyHint !== true) {
            hidden.push(tool.name);
            continue;
        }
        if (agentTools.length >= MAX_TOOLS_PER_SERVER) {
            hidden.push(tool.name);
            continue;
        }
        const rawSchema = tool.inputSchema && typeof tool.inputSchema === 'object' ? { ...tool.inputSchema } : { type: 'object', properties: {} };
        delete rawSchema.$schema;
        if (Buffer.byteLength(JSON.stringify(rawSchema), 'utf8') > MAX_TOOL_SCHEMA_BYTES) {
            hidden.push(tool.name);
            continue;
        }
        const name = externalToolName(slug, tool.name, usedNames);
        exposed.push(tool.name);
        agentTools.push({
            name,
            origin: 'external' as const,
            spec: {
                type: 'function' as const,
                function: {
                    name,
                    description: `[${slug}] ${tool.description ?? tool.name}`.slice(0, 2000),
                    parameters: { type: 'object', properties: {}, ...rawSchema },
                },
            },
            run: async (args, signal) => {
                const { text, isError } = textOfResult(await call(tool.name, args, signal));
                if (isError) throw new Error(text || 'The server reported an error.');
                return { summary: `${slug}: ${tool.name}`, result: text };
            },
        });
    }
    return { agentTools, exposed, hidden };
};

export interface ExternalConnection { agentTools: AgentTool[]; exposed: string[]; hidden: string[]; close: () => Promise<void> }

export const connectExternal = async (server: { name: string; url: string; token?: string | null }, allowPrivate: boolean): Promise<ExternalConnection> => {
    const transport = new StreamableHTTPClientTransport(new URL(server.url), {
        fetch: guardedFetch(allowPrivate) as any,
        requestInit: server.token ? { headers: { Authorization: `Bearer ${server.token}` } } : undefined,
    });
    const client = new Client({ name: 'crystal', version: '1.0.0' });
    const close = async () => { await client.close().catch(() => undefined); };
    try {
        await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
        const listed = await client.listTools(undefined, { timeout: CONNECT_TIMEOUT_MS });
        const { agentTools, exposed, hidden } = exposeTools(server.name, listed.tools as ListedTool[], (name, args, signal) =>
            client.callTool({ name, arguments: args }, undefined, { timeout: CALL_TIMEOUT_MS, signal }));
        return { agentTools, exposed, hidden, close };
    } catch (error) {
        await close();
        throw error;
    }
};
