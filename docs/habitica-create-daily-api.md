# Habitica Create Daily API

Retrieved: 2026-07-29

Source snapshot used for code validation: Habitica `v5.48.7` (`eaed3326c5bab809d3b220c0181530553c601f51`)

## Direct Answer

- Endpoint: `POST /api/v3/tasks/user`
- Auth headers required by the server: `x-api-user` and `x-api-key`
- Conditional header: `x-client` is required only if the Habitica server is configured with `ENFORCE_CLIENT_HEADER=true`
- Request body: JSON object for one task, or a JSON array of task objects for multiple tasks
- Minimal body to create a Daily: `{"type":"daily","text":"My daily"}`
- Response on success: HTTP `201`, with the created task object in `data` for one task, or an array of task objects in `data` for multiple tasks

## Daily-Specific Behavior

- `type` must be one of `habit`, `daily`, `todo`, `reward`
- For `daily`, the API/model supplies these defaults when omitted:
  - `frequency: "weekly"`
  - `everyX: 1`
  - `streak: 0`
  - `repeat`: all days true by default
  - `daysOfMonth: []`
  - `weeksOfMonth: []`
  - `startDate`: normalized during creation; the schema default is the current UTC date
- `startDate` is a Daily-only field
- `date` is for To Do tasks, not Dailies

## Validation And Errors

- Missing auth headers: `401 NotAuthorized`
- Invalid credentials: `401 NotAuthorized`
- Invalid or missing `type`: `400 BadRequest` with `invalidTaskType`
- Missing `text`: validation error, surfaced as `Path 'text' is required.`
- Invalid `alias`: must match `^[a-zA-Z0-9-_]+$`, must not be a UUID, must be unique for the user, and is only allowed on the user’s own task list
- Invalid reward `value`: must be `>= 0`
- Invalid `everyX`: must be an integer from `0` to `9999`

## Evidence

- Official API docs: https://apidoc.habitica.com/
  - The generated docs list `POST /api/v3/tasks/user` as "Create a new task belonging to the user" and document the body fields, success response, and error cases.
- Controller source: https://github.com/HabitRPG/habitica/blob/v5.48.7/website/server/controllers/api-v3/tasks.js#L53-L215
  - Confirms the route, `POST` method, `authWithHeaders()` middleware, and `201` response envelope.
- Auth middleware source: https://github.com/HabitRPG/habitica/blob/v5.48.7/website/server/middlewares/auth.js#L65-L130
  - Confirms `x-api-user` and `x-api-key` are required; `x-client` is conditionally enforced.
- Task model source: https://github.com/HabitRPG/habitica/blob/v5.48.7/website/server/models/task.js#L365-L408
  - Confirms Daily defaults and validation constraints such as `everyX` and `startDate`.
- Task model source: https://github.com/HabitRPG/habitica/blob/v5.48.7/website/server/models/task.js#L66-L90
  - Confirms alias validation and uniqueness constraints.

## Reusable Takeaway

To create a Habitica Daily, send an authenticated `POST` to `/api/v3/tasks/user` with at least `type=daily` and `text`. Habitica accepts either one task object or an array, returns the created task(s) in `data`, and enforces auth headers plus model validation on the Daily fields.
