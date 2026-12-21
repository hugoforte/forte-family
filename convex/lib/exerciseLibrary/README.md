# The exercise catalogue

`exercises.json` is [free-exercise-db](https://github.com/yuhonas/free-exercise-db)'s `dist/exercises.json` at commit `f00c92c7dcf1216a928a52c3706c7ce8e2f71ed5`: 876 exercises, released into the public domain under the Unlicense (`LICENSE.md`, copied from the same commit).

It is trimmed to the fields Training uses: `id`, `name`, `category`, `equipment`, `force`, `mechanic`, `level`, `primaryMuscles` and `secondaryMuscles`; the instructions and images are left out. `convex/lib/exercises.ts` serves each entry as the Exercise `lib:<id>`, with what a Set of it records worked out from its category, equipment and name. Workouts keep those ids, so a newer release must keep every id it had, or Workouts lose their Exercise's catalogue entry (they keep its name).
