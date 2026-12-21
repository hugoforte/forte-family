import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import { handleMcpMessage, LATEST_PROTOCOL_VERSION, type McpTool } from "./mcp";

const tools: McpTool[] = [
  { name: "who_am_i", description: "Who you act for", run: async () => ({ actingFor: "Sam" }) },
  {
    name: "refused",
    description: "Always refused",
    run: async () => {
      throw new ConvexError("No Access to Health");
    },
  },
  {
    name: "broken",
    description: "A bug",
    run: async () => {
      throw new Error("database exploded");
    },
  },
];

const call = (method: string, params?: object, id: number | string = 1) => ({ jsonrpc: "2.0", id, method, params });

describe("handleMcpMessage", () => {
  it("agrees on the client's protocol version when it knows it, else offers its latest", async () => {
    const known = await handleMcpMessage(call("initialize", { protocolVersion: "2025-06-18" }), tools);
    expect(known).toMatchObject({
      status: 200,
      body: {
        jsonrpc: "2.0",
        id: 1,
        result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "ForteFamily" } },
      },
    });
    const unknown = await handleMcpMessage(call("initialize", { protocolVersion: "1999-01-01" }), tools);
    expect(unknown.body).toMatchObject({ result: { protocolVersion: LATEST_PROTOCOL_VERSION } });
  });

  it("answers ping and lists the tools", async () => {
    expect((await handleMcpMessage(call("ping", undefined, "p"), tools)).body).toEqual({ jsonrpc: "2.0", id: "p", result: {} });
    const listed = await handleMcpMessage(call("tools/list"), tools);
    expect(listed.body).toMatchObject({
      result: { tools: [{ name: "who_am_i", description: "Who you act for", inputSchema: { type: "object" } }, {}, {}] },
    });
  });

  it("runs a tool and returns its result as text and as structured content", async () => {
    const result = await handleMcpMessage(call("tools/call", { name: "who_am_i", arguments: {} }), tools);
    expect(result.body).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [{ type: "text", text: JSON.stringify({ actingFor: "Sam" }, null, 2) }],
        structuredContent: { actingFor: "Sam" },
      },
    });
  });

  it("returns a refusal as a tool error the Agent can read, and lets a bug surface", async () => {
    const refused = await handleMcpMessage(call("tools/call", { name: "refused" }), tools);
    expect(refused.body).toMatchObject({
      result: { isError: true, content: [{ type: "text", text: "No Access to Health" }] },
    });
    await expect(handleMcpMessage(call("tools/call", { name: "broken" }), tools)).rejects.toThrow("database exploded");
  });

  it("refuses an unknown tool or method, a batch and a message that is not JSON-RPC", async () => {
    expect((await handleMcpMessage(call("tools/call", { name: "nothing" }), tools)).body).toMatchObject({
      error: { code: -32602, message: "No tool nothing" },
    });
    expect((await handleMcpMessage(call("resources/list"), tools)).body).toMatchObject({ error: { code: -32601 } });
    expect(await handleMcpMessage([call("ping")], tools)).toMatchObject({ status: 400, body: { id: null, error: { code: -32600 } } });
    expect(await handleMcpMessage({ hello: 1 }, tools)).toMatchObject({ status: 400, body: { error: { code: -32600 } } });
  });

  it("accepts notifications and responses without answering", async () => {
    expect(await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, tools)).toEqual({ status: 202 });
    expect(await handleMcpMessage({ jsonrpc: "2.0", id: 5, result: {} }, tools)).toEqual({ status: 202 });
  });
});
