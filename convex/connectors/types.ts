// The interface every Connector implements (ADR-0011). A Connector is a
// plugin in its own folder under convex/connectors/ that reaches one outside
// service. The core (convex/connections.ts) keeps its Connections, seals its
// sign-ins, runs it on a timer and writes what it brings in through the
// Training rules, checking Access; it never names a service.
import type { Area } from "../lib/accessRules";
import type { ExerciseType } from "../lib/trainingRules";
import type { WorkoutSet } from "../lib/workouts";

// A field the Member fills in to sign in to the service.
export type SignInField = { name: string; label: string; secret: boolean };

// An Exercise as the service names it, with the service's own id for it. The
// core takes the catalog's when catalogId names one; else the Family's own it
// made for this one before; else the Family's own of that name and type; else
// it adds one for the Family.
export type ImportedExerciseRef = { externalId: string; name: string; type: ExerciseType; equipment?: string; catalogId?: string };

export type ImportedExercise = { exercise: ImportedExerciseRef; equipment?: string; notes?: string; sets: WorkoutSet[] };

// A Workout as the service has it, with the service's own id for it, so a
// Workout is brought in once however often the Connector is polled.
export type ImportedWorkout = {
  externalId: string;
  at: number;
  durationMin?: number;
  title: string;
  notes?: string;
  exercises: ImportedExercise[];
  timeZone?: string;
};

// What a Connector keeps between runs: whatever lets it call the service
// again, such as a refresh token, and never the Member's password unless the
// service takes nothing else. The Connector sees it plain; the core seals it
// before it is stored.
export type Secret = string;

export type Connected = {
  // Who the Member is at the service, such as their email address, shown on
  // the Connection.
  account: string;
  secret: Secret;
  cursor?: string;
};

export type Polled = {
  // At most the limit poll was given, oldest first.
  workouts: ImportedWorkout[];
  // True when the service has more after these; the core polls again soon.
  more?: boolean;
  // Where the next poll starts: just after the last Workout returned.
  cursor?: string;
};

// The service refused, in words a Member can act on, such as a wrong
// password. Any other error is a bug in the Connector, shown on the
// Connection as a failure.
export class ConnectorRefusal extends Error {}

export type Connector = {
  id: string;
  name: string;
  area: Extract<Area, "training">;
  signIn: { kind: "password"; fields: SignInField[] };
  arrives: { kind: "poll"; everyMinutes: number };
  connect: (fields: Record<string, string>) => Promise<Connected>;
  // keep stores a secret the service rotated, at once: call it as soon as
  // the new one is in hand, before anything else that can fail.
  poll: (secret: Secret, cursor: string | undefined, limit: number, keep: (rotated: Secret) => Promise<void>) => Promise<Polled>;
};
