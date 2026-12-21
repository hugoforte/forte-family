import { httpRouter } from "convex/server";
import { authorizationServer, endpoint, onlyPost, protectedResource } from "./mcp";

const http = httpRouter();

http.route({ path: "/mcp", method: "POST", handler: endpoint });
for (const method of ["GET", "DELETE"] as const) http.route({ path: "/mcp", method, handler: onlyPost });
// RFC 9728 puts a resource's metadata under its path; some clients ask at
// the root instead.
for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
  http.route({ path, method: "GET", handler: protectedResource });
}
http.route({ path: "/.well-known/oauth-authorization-server", method: "GET", handler: authorizationServer });

export default http;
