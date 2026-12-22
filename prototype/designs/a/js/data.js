/* ForteFamily prototype: the invented Family and the in-memory store.
   Everything here is made up. State lives in localStorage so a click-through
   survives a reload; "Reset" in the banner puts the seed back. */
(function () {
  "use strict";
  var FF = (window.FF = window.FF || {});
  var KEY = "ff-prototype-v1";
  // Raise when the data's shape changes: saved state of another version is
  // dropped for the seed.
  var VERSION = 1;
  FF.VERSION = VERSION;
  var MIN = 60e3, H = 60 * MIN, D = 24 * H;

  function at(daysFromToday, hour, minute) {
    var d = new Date();
    d.setHours(hour || 0, minute || 0, 0, 0);
    return d.getTime() + daysFromToday * D;
  }
  var LB = 0.45359237;
  function lb(n) { return Math.round(n * LB * 100) / 100; }

  function series(days, start, drift, noise, seed) {
    var out = [], v = start, s = seed || 1;
    for (var i = days - 1; i >= 0; i--) {
      s = (s * 9301 + 49297) % 233280;
      var r = s / 233280 - 0.5;
      v = v + drift + r * noise;
      out.push({ at: at(-i, 7, 10), value: Math.round(v * 10) / 10 });
    }
    return out;
  }

  function seed() {
    var now = Date.now();
    return {
      version: VERSION,
      viewerId: "m1",
      family: { name: "Marlowe Family" },
      settings: { unit: "lb", notifications: false, backupStale: false, workerDown: false },

      members: [
        { id: "m1", name: "Dana Marlowe", role: "parent", email: "dana@example.com", signedIn: true, color: "#0f766e" },
        { id: "m2", name: "Sam Marlowe", role: "parent", email: "sam@example.com", signedIn: true, color: "#7c3aed" },
        { id: "m3", name: "Juniper Marlowe", role: "child", email: "juniper@example.com", signedIn: true, color: "#db2777" },
        { id: "m4", name: "Theo Marlowe", role: "child", email: "theo@example.com", signedIn: true, color: "#ea580c" },
        { id: "m5", name: "Wren Marlowe", role: "child", email: "wren@example.com", signedIn: false, signedInBefore: false, color: "#0284c7" }
      ],

      // Access per subject and Area. Parents always have Act (not stored).
      access: {
        "member:m3": { calendar: "act", tasks: "act", choresAndRewards: "act", food: "act", health: "act", training: "act", meetings: "act", notes: "act" },
        "member:m4": { calendar: "act", tasks: "act", choresAndRewards: "act", food: "act", health: "see", training: "act", meetings: "act", notes: "act" },
        "member:m5": { calendar: "see", tasks: "act", choresAndRewards: "act", food: "see", health: "off", training: "off", meetings: "act", notes: "off" },
        "agent:m1": { calendar: "act", tasks: "act", choresAndRewards: "suggest", food: "act", health: "suggest", training: "act", meetings: "see", notes: "see" },
        "agent:m2": { calendar: "see", tasks: "see", choresAndRewards: "off", food: "off", health: "see", training: "act", meetings: "off", notes: "off" },
        "agent:m3": { calendar: "see", tasks: "off", choresAndRewards: "act", food: "off", health: "off", training: "suggest", meetings: "off", notes: "off" },
        "agent:m4": { calendar: "off", tasks: "off", choresAndRewards: "off", food: "off", health: "off", training: "off", meetings: "off", notes: "off" },
        "agent:m5": { calendar: "off", tasks: "off", choresAndRewards: "off", food: "off", health: "off", training: "off", meetings: "off", notes: "off" },
        familyAgent: { calendar: "see", tasks: "suggest", choresAndRewards: "off", food: "suggest", health: "off", training: "off", meetings: "act", notes: "off" }
      },

      proposals: [
        { id: "p1", status: "pending", proposerId: "m4", byAgent: false, area: "choresAndRewards", at: now - 25 * MIN, summary: "Add the Chore Feed the cat, 3 Points, for Theo", apply: { kind: "addChore", chore: { title: "Feed the cat", points: 3, assigneeId: "m4", repeats: "daily" } } },
        { id: "p2", status: "pending", proposerId: "m2", byAgent: true, area: "training", at: now - 2 * H, summary: "Delete the Workout Easy run", apply: { kind: "deleteWorkout", workoutId: "w2" } },
        { id: "p3", status: "pending", proposerId: "m3", byAgent: true, area: "choresAndRewards", at: now - 5 * H, summary: "Change the Reward Movie pick to 25 Points", apply: { kind: "rewardPoints", rewardId: "r2", points: 25 } },
        { id: "p4", status: "pending", proposerId: null, byAgent: true, area: "food", at: now - 26 * H, summary: "Add 6 items from next week's Meal Plan to the Shopping List", apply: { kind: "shopping", items: ["Tortillas", "Bell peppers", "Red lentils", "Lasagna sheets", "Ricotta", "Ground turkey"] }, planned: true },
        { id: "p5", status: "approved", proposerId: "m3", byAgent: false, area: "choresAndRewards", at: now - 3 * D, decidedById: "m2", summary: "Add the Reward Sleepover, 120 Points" },
        { id: "p6", status: "approved", proposerId: "m1", byAgent: true, area: "choresAndRewards", at: now - 4 * D, decidedById: "m1", summary: "Assign the Chore Empty the dishwasher to Theo" },
        { id: "p7", status: "declined", proposerId: "m4", byAgent: false, area: "choresAndRewards", at: now - 6 * D, decidedById: "m1", summary: "Change the Chore Make your bed to 10 Points" }
      ],

      chores: [
        { id: "c1", title: "Empty the dishwasher", points: 3, assigneeId: "m4", dueAt: at(0, 19), repeats: "daily", status: "open" },
        { id: "c2", title: "Feed the fish", points: 1, assigneeId: null, dueAt: at(0, 8), repeats: "daily", status: "open" },
        { id: "c3", title: "Vacuum the living room", points: 5, assigneeId: "m3", dueAt: at(4, 12), repeats: "weekly", status: "open" },
        { id: "c4", title: "Make your bed", points: 1, assigneeId: "m5", dueAt: null, repeats: "daily", status: "done", doneById: "m5" },
        { id: "c5", title: "Take out the recycling", points: 4, assigneeId: "m3", dueAt: at(-1, 20), repeats: "weekly", status: "done", doneById: "m3" },
        { id: "c6", title: "Practice piano, 20 minutes", points: 2, assigneeId: "m3", dueAt: null, repeats: "daily", status: "open" }
      ],
      confirmed: [
        { id: "k1", title: "Set the table", points: 2, doneById: "m4", confirmedById: "m2", at: now - 20 * H },
        { id: "k2", title: "Fold the laundry", points: 5, doneById: "m3", confirmedById: "m1", at: now - 30 * H }
      ],
      points: { m3: 140, m4: 62, m5: 18 },
      pointsHistory: {
        m3: [
          { note: "Bought 30 min screen time", delta: -20, at: now - 2 * H },
          { note: "Fold the laundry", delta: 5, at: now - 30 * H },
          { note: "Vacuum the living room", delta: 5, at: now - 6 * D },
          { note: "Practice piano, 20 minutes", delta: 2, at: now - 2 * D }
        ],
        m4: [
          { note: "Set the table", delta: 2, at: now - 20 * H },
          { note: "Bought Ice cream trip", delta: -45, at: now - 4 * D },
          { note: "Empty the dishwasher", delta: 3, at: now - 2 * D }
        ],
        m5: [{ note: "Make your bed", delta: 1, at: now - 1 * D }]
      },

      rewards: [
        { id: "r1", title: "30 min screen time", points: 20 },
        { id: "r2", title: "Movie pick", points: 30 },
        { id: "r5", title: "Ice cream trip", points: 45 },
        { id: "r3", title: "Weekly Allowance", points: 50, allowance: { amount: 500, currency: "USD" } },
        { id: "r4", title: "Sleepover", points: 120 }
      ],
      purchases: [
        { id: "u1", rewardId: "r1", title: "30 min screen time", points: 20, memberId: "m3", at: now - 2 * H, status: "waiting" },
        { id: "u2", rewardId: "r5", title: "Ice cream trip", points: 45, memberId: "m4", at: now - 4 * D, status: "given", decidedById: "m1" }
      ],

      exercises: [
        { id: "x1", name: "Barbell Squat", type: "weightReps", equipment: "Barbell" },
        { id: "x2", name: "Bench Press", type: "weightReps", equipment: "Barbell" },
        { id: "x3", name: "Barbell Row", type: "weightReps", equipment: "Barbell" },
        { id: "x4", name: "Overhead Press", type: "weightReps", equipment: "Barbell" },
        { id: "x5", name: "Deadlift", type: "weightReps", equipment: "Barbell" },
        { id: "x6", name: "Pull-up", type: "weightedBodyweight", equipment: "" },
        { id: "x7", name: "Assisted Pull-up", type: "assistedBodyweight", equipment: "Machine" },
        { id: "x8", name: "Push-up", type: "reps", equipment: "" },
        { id: "x9", name: "Plank", type: "duration", equipment: "" },
        { id: "x10", name: "Running", type: "distanceDuration", equipment: "" },
        { id: "x11", name: "Freestyle Swim", type: "distanceDuration", equipment: "" },
        { id: "x12", name: "Dumbbell Curl", type: "weightReps", equipment: "Dumbbell" },
        { id: "x13", name: "Goblet Squat", type: "weightReps", equipment: "Kettlebell" },
        { id: "x20", name: "Trampoline Jumps", type: "duration", equipment: "Trampoline", own: true }
      ],
      workouts: [
        { id: "w1", memberId: "m1", title: "StrongLifts Workout A", at: at(-2, 6, 30), durationMin: 48, program: "A", exercises: [
          { exerciseId: "x1", sets: [{ kind: "warmup", reps: 5, kg: lb(45) }, { kind: "warmup", reps: 5, kg: lb(95) }].concat(rep(5, { kind: "normal", reps: 5, kg: lb(175) })) },
          { exerciseId: "x2", sets: rep(5, { kind: "normal", reps: 5, kg: lb(115) }) },
          { exerciseId: "x3", sets: rep(5, { kind: "normal", reps: 5, kg: lb(135) }) }
        ] },
        { id: "w2", memberId: "m2", title: "Easy run", at: at(-4, 7, 0), durationMin: 32, exercises: [{ exerciseId: "x10", sets: [{ kind: "normal", distanceM: 5000, durationS: 1920 }] }] },
        { id: "w3", memberId: "m3", title: "Swim practice", at: at(-3, 16, 30), durationMin: 60, exercises: [{ exerciseId: "x11", sets: [{ kind: "normal", distanceM: 1200, durationS: 1800 }] }], notes: "Worked on flip turns." },
        { id: "w4", memberId: "m1", title: "Upper body strength", at: at(-4, 18, 0), durationMin: 35, source: "Tonal", exercises: [
          { exerciseId: "x12", equipment: "Tonal Handle", sets: rep(3, { kind: "normal", reps: 10, kg: lb(25) }) },
          { exerciseId: "x4", equipment: "Tonal Smart Bar", sets: rep(3, { kind: "normal", reps: 8, kg: lb(55) }) }
        ] },
        { id: "w5", memberId: "m4", title: "Push-ups and plank", at: at(-1, 17, 15), durationMin: 15, exercises: [
          { exerciseId: "x8", sets: rep(3, { kind: "normal", reps: 12 }) },
          { exerciseId: "x9", sets: rep(2, { kind: "normal", durationS: 45 }) }
        ] },
        { id: "w6", memberId: "m1", title: "StrongLifts Workout B", at: at(-5, 6, 30), durationMin: 44, program: "B", exercises: [
          { exerciseId: "x1", sets: rep(5, { kind: "normal", reps: 5, kg: lb(170) }) },
          { exerciseId: "x4", sets: rep(5, { kind: "normal", reps: 5, kg: lb(80) }) },
          { exerciseId: "x5", sets: [{ kind: "normal", reps: 5, kg: lb(215) }] }
        ] }
      ],
      enrollments: {
        m1: { programId: "stronglifts", unit: "lb", next: "B", restMin: 3, warmUps: true, weights: { squat: 180, bench: 120, row: 140, press: 85, deadlift: 225 }, failures: { press: 1 } }
      },
      connections: [
        { id: "cn1", memberId: "m1", connectorId: "tonal", account: "dana@example.com", lastPolledAt: now - 40 * MIN }
      ],
      backups: [
        { at: at(0, 2, 10), sizeMb: 18.4, ok: true },
        { at: at(-1, 2, 11), sizeMb: 18.3, ok: true },
        { at: at(-2, 2, 9), sizeMb: 18.1, ok: true },
        { at: at(-3, 2, 12), sizeMb: 18.0, ok: true },
        { at: at(-4, 2, 10), sizeMb: 17.9, ok: true }
      ],
      worker: { setUp: true, lastSeen: now - 3 * MIN, waiting: 0, lastCheck: { at: now - 1 * D, status: "done", model: "local-small", reply: "ready", ms: 840 } },
      aiClients: [
        { id: "ac1", memberId: "m1", client: "Claude", added: now - 12 * D, lastUsed: now - 2 * H },
        { id: "ac2", memberId: "m2", client: "ChatGPT", added: now - 5 * D, lastUsed: now - 3 * D },
        { id: "ac3", memberId: "m3", client: "Claude", added: now - 2 * D, lastUsed: now - 6 * H }
      ],

      activity: [
        { text: "Theo Marlowe proposed in Chores and Rewards: Add the Chore Feed the cat, 3 Points, for Theo", at: now - 25 * MIN },
        { text: "Juniper Marlowe bought the Reward 30 min screen time", at: now - 2 * H },
        { text: "Sam Marlowe's Agent proposed in Training: Delete the Workout Easy run", at: now - 2 * H },
        { text: "Juniper Marlowe's Agent proposed in Chores and Rewards: Change the Reward Movie pick to 25 Points", at: now - 5 * H },
        { text: "Wren Marlowe marked the Chore Make your bed done", at: now - 6 * H },
        { text: "Sam Marlowe confirmed Theo Marlowe's Chore Set the table", at: now - 20 * H },
        { text: "Juniper Marlowe marked the Chore Take out the recycling done", at: now - 22 * H },
        { text: "Dana Marlowe confirmed Juniper Marlowe's Chore Fold the laundry", at: now - 30 * H },
        { text: "Dana Marlowe logged the Workout StrongLifts Workout A", at: at(-2, 7, 20) },
        { text: "Dana Marlowe set the Access of Juniper Marlowe's Agent in Chores and Rewards to Act", at: now - 2 * D },
        { text: "Juniper Marlowe connected Claude as their Agent", at: now - 2 * D },
        { text: "Sam Marlowe approved what Juniper Marlowe proposed in Chores and Rewards: Add the Reward Sleepover, 120 Points", at: now - 3 * D },
        { text: "Dana Marlowe gave Theo Marlowe Ice cream trip", at: now - 4 * D },
        { text: "Dana Marlowe connected Tonal", at: now - 9 * D },
        { text: "Dana Marlowe added Wren Marlowe", at: now - 11 * D },
        { text: "Theo Marlowe signed in for the first time", at: now - 12 * D },
        { text: "Dana Marlowe added Theo Marlowe", at: now - 13 * D },
        { text: "The Family started with Dana Marlowe as its first Parent", at: now - 14 * D }
      ],

      /* ---------- Planned slices ---------- */
      health: {
        observations: {
          m1: {
            weight: series(60, 148.5, -0.03, 1.2, 7),
            bodyFat: series(60, 25.2, -0.012, 0.4, 11),
            pulse: series(30, 61, 0, 3, 5),
            bp: [{ at: at(0, 7, 5), sys: 118, dia: 76 }, { at: at(-1, 7, 2), sys: 121, dia: 78 }, { at: at(-3, 7, 9), sys: 116, dia: 75 }],
            sleep: series(14, 7.1, 0, 0.8, 3)
          },
          m2: {
            weight: series(60, 191, 0.02, 1.4, 13),
            pulse: series(30, 66, 0, 3, 17),
            sleep: series(14, 6.6, 0, 0.9, 19),
            bp: [{ at: at(-1, 8, 0), sys: 128, dia: 82 }]
          },
          m3: { height: [{ at: at(-180, 9), value: 59.0 }, { at: at(-90, 9), value: 59.8 }, { at: at(-5, 9), value: 60.6 }], weight: series(10, 92, 0, 0.6, 23) },
          m4: { height: [{ at: at(-180, 9), value: 51.2 }, { at: at(-5, 9), value: 52.4 }] },
          m5: { height: [{ at: at(-180, 9), value: 44.0 }, { at: at(-5, 9), value: 45.3 }] }
        },
        alerts: [
          { id: "al1", memberId: "m2", text: "LDL cholesterol 142 mg/dL is above the lab's range (under 100)", at: now - 6 * D, source: "Lab Report" },
          { id: "al2", memberId: "m2", text: "Resting pulse has been above your Baseline (58 to 66) for 4 days", at: now - 1 * D, source: "Oura" }
        ],
        documents: [
          { id: "doc1", kind: "Lab Report", memberId: "m2", title: "Lipid and metabolic panel", lab: "Northside Lab (invented)", at: at(-7, 9), status: "drafts", results: [
            { name: "LDL cholesterol", value: 142, unit: "mg/dL", range: "under 100", flag: "high", approved: null },
            { name: "HDL cholesterol", value: 52, unit: "mg/dL", range: "over 40", flag: null, approved: null },
            { name: "Triglycerides", value: 118, unit: "mg/dL", range: "under 150", flag: null, approved: null },
            { name: "Glucose, fasting", value: 91, unit: "mg/dL", range: "65 to 99", flag: null, approved: null },
            { name: "Vitamin D, 25-OH", value: 24, unit: "ng/mL", range: "30 to 100", flag: "low", approved: null }
          ] },
          { id: "doc2", kind: "Body Scan", memberId: "m1", title: "DEXA body composition", lab: "Lakeside Imaging (invented)", at: at(-20, 10), status: "approved", results: [
            { name: "Body fat", value: 24.1, unit: "%", range: "", flag: null, approved: true },
            { name: "Lean mass", value: 104.2, unit: "lb", range: "", flag: null, approved: true },
            { name: "Visceral fat", value: 0.6, unit: "lb", range: "", flag: null, approved: true },
            { name: "Bone density T-score", value: 0.4, unit: "", range: "-1.0 and up", flag: null, approved: true }
          ] }
        ],
        medications: [
          { id: "md1", memberId: "m3", name: "Allergy tablet", dose: "10 mg", schedule: "Every day at 7:30 AM", doses: { today: "taken" } },
          { id: "md2", memberId: "m1", name: "Vitamin D", dose: "2000 IU", schedule: "Every day at 8:00 AM", doses: { today: "due" } },
          { id: "md3", memberId: "m2", name: "Fish oil", dose: "1 g", schedule: "Every day with dinner", doses: { today: "due" } }
        ],
        visits: [
          { id: "v1", memberId: "m4", who: "Dentist, Dr. Alvarez (invented)", at: at(17, 15, 30), note: "Six-month cleaning" },
          { id: "v2", memberId: "m2", who: "Family doctor (invented)", at: at(-6, 10), note: "Annual check-up. Lab work ordered." }
        ],
        connectors: [
          { id: "withings", name: "Withings", what: "Scale and blood pressure cuff", mine: { m1: { account: "dana@example.com", last: now - 3 * H } } },
          { id: "oura", name: "Oura", what: "Sleep, resting pulse, readiness", mine: { m2: { account: "sam@example.com", last: now - 50 * MIN } } },
          { id: "hae", name: "Health Auto Export", what: "Apple Watch and Apple Health, every day (a paid feature on each iPhone)", mine: {} }
        ]
      },

      calendar: {
        calendars: [
          { id: "g1", name: "Marlowe Family", sharedWith: "everyone", color: "#0f766e", on: true },
          { id: "g2", name: "Dana's work", sharedWith: "Dana only", color: "#7c3aed", on: true },
          { id: "g3", name: "School", sharedWith: "everyone", color: "#ea580c", on: true }
        ],
        lastSync: now - 4 * MIN,
        events: [
          { id: "e1", calendarId: "g1", title: "Swim practice", start: at(0, 16, 30), end: at(0, 17, 30), who: ["m3"] },
          { id: "e2", calendarId: "g2", title: "Team planning", start: at(0, 10), end: at(0, 11), who: ["m1"] },
          { id: "e3", calendarId: "g3", title: "Winter concert", start: at(1, 18), end: at(1, 19, 30), who: ["m3", "m4", "m5"] },
          { id: "e4", calendarId: "g1", title: "Grandma visits", start: at(2, 12), end: at(2, 20), who: [] },
          { id: "e5", calendarId: "g1", title: "Family Meeting", start: at(5, 17), end: at(5, 17, 45), who: [] },
          { id: "e6", calendarId: "g1", title: "Theo: dentist", start: at(17, 15, 30), end: at(17, 16, 30), who: ["m4"] },
          { id: "e7", calendarId: "g3", title: "No school", start: at(3, 8), end: at(3, 15), who: ["m3", "m4", "m5"], allDay: true }
        ]
      },

      tasks: {
        projects: [
          { id: "pj1", name: "Paint the deck", sections: ["Prep", "Paint", "Clean up"], color: "#ea580c" },
          { id: "pj2", name: "Lake trip in June", sections: ["Book", "Pack", "Plan days"], color: "#0284c7" }
        ],
        items: [
          { id: "t1", title: "Buy stain and brushes", projectId: "pj1", section: "Prep", assigneeId: "m2", dueAt: at(2, 17), state: "todo", subtasks: [{ t: "Pick a color", d: true }, { t: "Check the garage first", d: false }] },
          { id: "t2", title: "Power wash the deck", projectId: "pj1", section: "Prep", assigneeId: "m2", dueAt: at(6, 10), state: "doing", subtasks: [] },
          { id: "t3", title: "First coat", projectId: "pj1", section: "Paint", assigneeId: "m1", dueAt: at(9, 10), state: "todo", subtasks: [] },
          { id: "t4", title: "Return the sprayer", projectId: "pj1", section: "Clean up", assigneeId: null, dueAt: null, state: "todo", subtasks: [] },
          { id: "t5", title: "Book the cabin", projectId: "pj2", section: "Book", assigneeId: "m1", dueAt: at(1, 12), state: "todo", subtasks: [] },
          { id: "t6", title: "Make a packing list", projectId: "pj2", section: "Pack", assigneeId: "m3", dueAt: null, state: "todo", subtasks: [] },
          { id: "t7", title: "Renew library cards", projectId: null, section: null, assigneeId: "m1", dueAt: at(0, 18), state: "todo", subtasks: [] },
          { id: "t8", title: "Change the furnace filter", projectId: null, section: null, assigneeId: "m2", dueAt: at(3, 9), state: "todo", repeats: "Every 3 months", subtasks: [] },
          { id: "t9", title: "Sign the field trip form", projectId: null, section: null, assigneeId: "m1", dueAt: at(-1, 9), state: "done", fromMeeting: "Family Meeting, " + new Date(at(-9, 17)).toLocaleDateString("en-US", { month: "short", day: "numeric" }), subtasks: [] },
          { id: "t10", title: "Plan Wren's birthday party", projectId: null, section: null, assigneeId: "m2", dueAt: at(12, 12), state: "todo", fromMeeting: "Family Meeting, " + new Date(at(-9, 17)).toLocaleDateString("en-US", { month: "short", day: "numeric" }), subtasks: [] }
        ],
        templates: ["Trip packing", "Birthday party", "Back to school"],
        imports: { todo: { lists: 4, tasks: 37, done: false }, asana: { projects: 2, tasks: 21, done: false } }
      },

      food: {
        recipes: [
          { id: "rc1", title: "Sheet-pan chicken fajitas", minutes: 35, serves: 4, source: "recipes.example.com", tags: ["Dinner", "Weeknight"], ingredients: ["1.5 lb chicken thighs", "3 bell peppers", "1 onion", "8 tortillas", "2 tbsp fajita seasoning", "1 lime"], steps: ["Heat the oven to 425 F.", "Slice the chicken, peppers and onion.", "Toss with oil and seasoning on a sheet pan.", "Roast 20 to 25 minutes.", "Serve in warm tortillas with lime."] },
          { id: "rc2", title: "Red lentil soup", minutes: 40, serves: 6, source: "Added by Dana's Agent", tags: ["Dinner", "Freezes well"], ingredients: ["1.5 cups red lentils", "1 onion", "2 carrots", "1 can tomatoes", "6 cups stock", "1 tsp cumin"], steps: ["Soften the onion and carrots.", "Add the rest and simmer 25 minutes.", "Blend half and stir back in."] },
          { id: "rc3", title: "Banana pancakes", minutes: 20, serves: 4, source: "Family recipe", tags: ["Breakfast", "Kids cook"], ingredients: ["2 ripe bananas", "2 eggs", "1 cup flour", "1 cup milk", "1 tsp baking powder"], steps: ["Mash the bananas.", "Whisk in the rest.", "Cook small pancakes on a hot pan."] },
          { id: "rc4", title: "Veggie lasagna", minutes: 75, serves: 8, source: "recipes.example.com", tags: ["Dinner", "Weekend"], ingredients: ["12 lasagna sheets", "15 oz ricotta", "2 cups spinach", "3 cups tomato sauce", "2 cups mozzarella"], steps: ["Layer sauce, sheets, ricotta and spinach.", "Top with mozzarella.", "Bake 45 minutes at 375 F."] },
          { id: "rc5", title: "Turkey chili", minutes: 50, serves: 6, source: "cooking.example.org", tags: ["Dinner", "Freezes well"], ingredients: ["1 lb ground turkey", "2 cans beans", "1 can tomatoes", "1 onion", "2 tbsp chili powder"], steps: ["Brown the turkey with the onion.", "Add the rest and simmer 30 minutes."] }
        ],
        // Meal Plan: day offset from Monday of this week, slot, what.
        plan: [
          { day: 0, slot: "Dinner", recipeId: "rc1" }, { day: 1, slot: "Dinner", recipeId: "rc2" }, { day: 2, slot: "Dinner", text: "Leftovers" },
          { day: 3, slot: "Dinner", recipeId: "rc5" }, { day: 4, slot: "Dinner", text: "Eating out" }, { day: 5, slot: "Breakfast", recipeId: "rc3" },
          { day: 5, slot: "Dinner", recipeId: "rc4" }, { day: 6, slot: "Dinner", text: "Leftovers" }
        ],
        pantry: [
          { id: "pt1", name: "Milk, 2%", amount: "1 gal", place: "Fridge", expiresAt: at(2), barcode: "0000000000017" },
          { id: "pt2", name: "Eggs", amount: "8", place: "Fridge", expiresAt: at(12), barcode: "0000000000024" },
          { id: "pt3", name: "Spinach", amount: "1 bag", place: "Fridge", expiresAt: at(1), barcode: "" },
          { id: "pt4", name: "Red lentils", amount: "2 lb", place: "Pantry", expiresAt: at(210), barcode: "0000000000031" },
          { id: "pt5", name: "Canned tomatoes", amount: "3 cans", place: "Pantry", expiresAt: at(400), barcode: "0000000000048" },
          { id: "pt6", name: "Frozen peas", amount: "1 bag", place: "Freezer", expiresAt: at(120), barcode: "0000000000055" },
          { id: "pt7", name: "Paper towels", amount: "4 rolls", place: "Garage", expiresAt: null, barcode: "0000000000062" },
          { id: "pt8", name: "Yogurt", amount: "2 cups", place: "Fridge", expiresAt: at(-1), barcode: "0000000000079" }
        ],
        shopping: [
          { id: "s1", name: "Bananas", done: false, by: "Juniper Marlowe" },
          { id: "s2", name: "Milk, 2%", done: false, by: "Pantry (running low)" },
          { id: "s3", name: "Chicken thighs, 1.5 lb", done: false, by: "Meal Plan: fajitas" },
          { id: "s4", name: "Coffee", done: true, by: "Sam Marlowe" },
          { id: "s5", name: "Dish soap", done: false, by: "Dana Marlowe" }
        ]
      },

      meetings: {
        list: [
          { id: "mt1", kind: "family", title: "Family Meeting", at: at(5, 17), status: "upcoming", agenda: [
            { id: "ag1", text: "Last week's Action Items", by: "The Family Agent" },
            { id: "ag2", text: "Meal Plan for next week", by: "The Family Agent" },
            { id: "ag3", text: "Screen time on school nights", by: "Juniper Marlowe", conflict: true },
            { id: "ag4", text: "Wren's birthday: who does what", by: "Sam Marlowe" },
            { id: "ag5", text: "How we improve as a family", by: "The Family Agent" }
          ] },
          { id: "mt2", kind: "family", title: "Family Meeting", at: at(-9, 17), status: "done", minutes: 38,
            transcript: [
              { who: "Dana Marlowe", t: "0:12", text: "Okay, first the Action Items from last week. The field trip form?" },
              { who: "Sam Marlowe", t: "0:20", text: "Still needs a signature. Dana, can you take it?" },
              { who: "Juniper Marlowe", t: "2:41", text: "Can we do pancakes on Saturday? I can make them." },
              { who: "Theo Marlowe", t: "3:05", text: "Only if I get to flip them." },
              { who: "Sam Marlowe", t: "9:30", text: "Wren's birthday is coming. I can plan the party if someone helps with the cake." }
            ],
            decisions: ["Juniper makes banana pancakes on Saturdays.", "Screen time stays at 1 hour on school nights for now; revisit next week."],
            actionItems: ["t9", "t10"]
          },
          { id: "mt3", kind: "parents", title: "Parents' Meeting", at: at(-5, 21), status: "done", minutes: 22,
            transcript: [{ who: "Sam Marlowe", t: "0:05", text: "Let's go over the holiday budget and the lake trip." }],
            decisions: ["Book the cabin by Friday."], actionItems: ["t5"] }
        ]
      },

      notes: [
        { id: "n1", title: "Babysitter info", ownerId: "m1", shared: "Family", updated: now - 3 * D, body: "Bedtimes: Wren 7:30, Theo 8:30, Juniper 9:30.\nAllergies: Juniper, pollen (tablet in the morning).\nEmergency: call Dana first, then Sam." },
        { id: "n2", title: "Gift ideas", ownerId: "m1", shared: "Private", updated: now - 1 * D, body: "Theo: a Lego set, a headlamp.\nJuniper: swim goggles, a sketchbook.\nWren: a scooter helmet." },
        { id: "n3", title: "House codes", ownerId: "m2", shared: "Parents", updated: now - 10 * D, body: "Garage keypad and Wi-Fi are in the shared password manager." },
        { id: "n4", title: "Summer camp options", ownerId: "m3", shared: "Family", updated: now - 2 * D, body: "Art camp, two weeks in July.\nSwim camp, one week in June." }
      ],

      chat: [
        { from: "me", text: "What's on this week?", at: now - 50 * MIN },
        { from: "agent", text: "This week: swim practice today at 4:30 PM, the winter concert tomorrow at 6 PM, Grandma visits on " + new Date(at(2)).toLocaleDateString("en-US", { weekday: "long" }) + ", and the Family Meeting on " + new Date(at(5)).toLocaleDateString("en-US", { weekday: "long" }) + " at 5 PM. 3 Chores are open and 2 wait for a Parent.", at: now - 49 * MIN },
        { from: "me", text: "Add milk to the shopping list", at: now - 30 * MIN },
        { from: "agent", text: "Added Milk, 2% to the Shopping List.", at: now - 30 * MIN }
      ]
    };

    function rep(n, set) { var a = []; for (var i = 0; i < n; i++) a.push(Object.assign({}, set)); return a; }
  }
  function rep(n, set) { var a = []; for (var i = 0; i < n; i++) a.push(Object.assign({}, set)); return a; }

  FF.load = function () {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var db = JSON.parse(raw);
        if (db && db.version === VERSION) return db;
      }
    } catch (e) {
      console.warn("Prototype state could not be read; starting from the seed.", e);
    }
    return seed();
  };
  FF.save = function () {
    try { localStorage.setItem(KEY, JSON.stringify(FF.db)); } catch (e) { console.warn("Prototype state could not be saved", e); }
  };
  FF.reset = function () {
    FF.db = seed();
    FF.save();
  };
  FF.db = FF.load();
  FF.time = { MIN: MIN, H: H, D: D, at: at };
})();
