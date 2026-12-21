import { httpRouter } from "convex/server";
import { endpoint, onlyPost, protectedResource } from "./mcp";

const http = httpRouter();

http.route({ path: "/mcp", method: "POST", handler: endpoint });
for (const method of ["GET", "DELETE"] as const) http.route({ path: "/mcp", method, handler: onlyPost });
// RFC 9728: a resource's metadata sits under the resource's own path.
http.route({ path: "/.well-known/oauth-protected-resource/mcp", method: "GET", handler: protectedResource });

export default http;
