import type { useQueries, useQuery } from "convex/react";

// Convex's useQueries from a test's own useQuery: each answer by its name, and
// an Error for one that throws, as the real one hands it over.
export const queriesFrom =
  (ask: (query: Parameters<typeof useQuery>[0], args: object) => unknown): typeof useQueries =>
  (queries) =>
    Object.fromEntries(
      Object.entries(queries).map(([name, { query, args }]) => {
        try {
          return [name, ask(query, args) as never];
        } catch (error) {
          return [name, error as Error];
        }
      }),
    );
