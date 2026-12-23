/* ForteFamily prototype: every screen, for the index page. [path, title, slice]
   A slice number marks a planned screen; null marks one the app has today;
   a word marks an idea on no slice yet, shown as its badge. */
(function () {
  "use strict";
  window.FF = window.FF || {};
  window.FF.SCREENS = [
    { group: "Signed out", items: [
      ["/signin", "Sign in", null],
      ["/signin/authkit", "Hosted sign-in (stand-in)", null],
      ["/not-a-member", "Not a Member of this Family", null],
      ["/sign-in-reset", "Your sign-in needs a reset", null],
      ["/link-failed", "We couldn't check your sign-in", null]
    ] },
    { group: "Family, Access and Proposals (slices 1 and 2)", items: [
      ["/", "Home", null],
      ["/more", "More", null],
      ["/family", "Family: Members, add a Member, the Worker check", null],
      ["/access", "Access per Area for Members and Agents", null],
      ["/proposals", "Proposals and the Parents' queue", null],
      ["/activity", "Activity", null],
      ["/notifications", "Notifications on this device", null],
      ["/theme", "Theme: pick how the app looks for you", "idea"],
      ["/family/theme", "The Family's theme, for who has not picked (Parents)", "idea"],
      ["/ai-clients", "Outside AI clients (connector setup)", null],
      ["/backup", "Backup status", null],
      ["/worker", "The Worker", null],
      ["/404", "Page not found", null]
    ] },
    { group: "Chores and Rewards (slice 3)", items: [
      ["/chores", "Chores: to do, confirm, add, Points", null],
      ["/chores/rewards", "Rewards: buy, give, Allowance, Points history", null]
    ] },
    { group: "Training (slice 4)", items: [
      ["/training", "Workouts, the Program card, history", null],
      ["/training/log", "Log a Workout", null],
      ["/training/log?program=1", "Log the next StrongLifts workout", null],
      ["/training/program", "Start or change StrongLifts 5×5", null],
      ["/training/exercises", "Exercises: the Catalog and the Family's own", null],
      ["/training/connections", "Connections (Tonal)", null],
      ["/training/import", "Bring in history from the old planner", null]
    ] },
    { group: "Health (slice 5)", items: [
      ["/health", "Health overview: Alerts, latest, Doses, Visits", 5],
      ["/health/trends", "Trends with Baseline", 5],
      ["/health/add", "Add an Observation", 5],
      ["/health/reports", "Lab Reports and Body Scans", 5],
      ["/health/reports/doc1", "Check a Lab Report's Drafts", 5],
      ["/health/medications", "Medications and Doses", 5],
      ["/health/connections", "Withings, Oura, Health Auto Export", 5],
      ["/health/summary", "Doctor's summary", 5]
    ] },
    { group: "Calendar (slice 6)", items: [
      ["/calendar", "The week, with Tasks and Chores due", 6],
      ["/calendar/event?id=e3", "An Event", 6],
      ["/calendar/new", "Add an Event", 6],
      ["/calendar/settings", "Calendars and Google sync", 6]
    ] },
    { group: "Tasks and Projects (slice 7)", items: [
      ["/tasks", "My Tasks", 7],
      ["/tasks/task?id=t1", "A Task with subtasks", 7],
      ["/tasks/projects", "Projects and templates", 7],
      ["/tasks/board?id=pj1", "A Project's board", 7],
      ["/tasks/import", "Bring in from To Do and Asana", 7]
    ] },
    { group: "Food (slice 8)", items: [
      ["/food", "Meal Plan", 8],
      ["/food/recipes", "Recipes", 8],
      ["/food/recipe?id=rc1", "A Recipe", 8],
      ["/food/import", "Add a Recipe from a link", 8],
      ["/food/pantry", "Pantry: barcodes and expiry", 8],
      ["/food/shopping", "Shopping List", 8]
    ] },
    { group: "Meetings (slice 9)", items: [
      ["/meetings", "Meetings", 9],
      ["/meetings/agenda?id=mt1", "The next Family Meeting's agenda", 9],
      ["/meetings/record?id=mt1", "Recording a Meeting", 9],
      ["/meetings/minutes?id=mt2", "Minutes: Decisions, Action Items, Transcript", 9]
    ] },
    { group: "Notes and your Agent (slice 10)", items: [
      ["/notes", "Notes", 10],
      ["/notes/edit?id=n1", "A Note", 10],
      ["/chat", "Talk to your Agent", 10]
    ] }
  ];
})();
