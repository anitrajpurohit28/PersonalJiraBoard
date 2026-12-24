# Personal Jira Board

A small local dashboard for your Jira tasks. Create tasks and subtasks, add comments, attach files, link issues, and select multiple tasks to mark Done or delete. Tasks are assigned to you automatically. New parent tasks default to Medium priority; new subtasks inherit their parent’s priority and labels, which you can override. No AI service or browser extension is required.

[Install on Mac](#install-on-this-mac) · [Install on Windows](#install-on-windows)

## Configuration

**For browser mode or a preconfigured desktop build, use `config/app.json` for your Jira email and board URL and `config/credentials.json` for your token.** The Windows desktop build and published ZIPs also let you enter these details in the app on first launch.

1. Copy [config/app.example.json](config/app.example.json) to `config/app.json`. Set your Jira login email and the full URL of the Jira board you want to use.
2. Copy [config/credentials.example.json](config/credentials.example.json) to `config/credentials.json`. Set your Jira API token.

If you use these files, replace the example placeholders with your own details. You can also enter the token in **Connect Jira**.

Example `config/app.json`:

```json
{
  "email": "your-jira-login@example.com",
  "jiraUrl": "https://your-site.atlassian.net/jira/software/projects/PROJECT/boards/123"
}
```

Example `config/credentials.json` using your [Jira API token](https://id.atlassian.com/manage-profile/security/api-tokens):

```json
{
  "apiToken": "paste-your-Jira-API-token-here"
}
```

Both configuration files are Git-ignored. Keep your real account settings and API token private; commit only the generic example files.

**PersonalJiraBoard** appears at the top left with your verified Jira login email underneath. Before connection details load, it uses the email from `config/app.json`. Only the configured email can connect. The project, issue types, columns, priorities and required fields come from Jira. Ordinary and scoped API tokens are supported; your account and token must have permission for the actions you use. `JIRA_API_TOKEN` can also be supplied in the process environment.

## Areas

Use the switcher beside **PersonalJiraBoard** to work in one Area at a time. New tasks default to the selected Area. Change **Area** in task details, or select tasks and use **Move to area…** for a bulk move. A task and its subtasks stay in one Area, including completed subtasks. Active, Done, search, tags, reminders and overdue lists respect the selected Area.

For recoverable Areas, create one **Dropdown / single-select** custom field named **Area** in your Jira project, with choices such as Work, Personal and Learn. Add the **same existing field** to both Task and Subtask in **Space settings → Work types**, then save both layouts. Either Description fields or Context fields is fine. The app discovers the field and its choices automatically; `config/app.json` still only needs email and Jira URL.

Existing local Areas migrate by matching their names to the Jira choices. If a choice is missing, the app keeps the local assignments and shows the missing names under **Areas** until you add those choices in Jira. Existing Jira parent assignments take precedence. Area moves enter the durable offline queue, update Jira's Area field when connected, and bring the subtasks with the parent. Changes made to a parent's Area directly in Jira return to the app and apply to its subtasks. Conflicting offline changes wait for review in the sync queue.

**Add, rename or remove Area choices in Jira Space settings → Fields → Area.** The app imports them automatically. Removing a choice never deletes tasks. On a fresh installation connected to the same board, Jira restores the choices and task assignments. Without a Jira Area dropdown, legacy local Areas remain available through **+ Area**.

Drag Area tabs left or right to choose their order, including Unassigned. Alt+Left/Right moves a focused Area button with the keyboard. The order is saved on this device, works offline, and is retained when Jira refreshes its Area choices. Reordering tabs keeps task assignments and the selected Area unchanged. New Areas append after existing ones.

Area tabs show the unfinished task and subtask counts for each Area. Areas, tags, Priority, Sort, Active/Done and attention filters share the same selection highlight in both themes. Active shows the visible matching count for the selected Area and filters. The Done badge counts main tasks and subtasks completed in that Area during the current calendar month. The Done board shows the Area's full completion history, grouped by month with the latest first and each parent's subtasks kept together. Date grouping uses the device's local calendar. Items without a known completion date have their own section.

## Board and task details

Turn on **Local Mode** in the sidebar to work on this device with Jira connections and uploads blocked. It works before the first Jira connection and stays on across restarts. Turning it off shows a warning and then asks whether to sync the saved work to Jira. **Yes** allows uploads to the configured Jira board. **No** keeps Jira sync on hold, including for later edits. You can approve sync later from **Jira sync**. Task-related checks run on board activity while Local Mode is on or sync is on hold. A recurring task wakes the board once its next occurrence is ready to be created.

Open **Reports** between Done and Reminders in the left panel. Reports opens on the board's current Area, and the Area tiles follow the board's saved order. Each Area has its own monthly completion charts. Financial years run from April through March and appear newest first. The current year compares completions so far with the same period last year. **Completed tasks** starts with the selected Area's full dated history. Use From and To to narrow it to an inclusive date range. **Export CSV** saves the selected Area's monthly totals or task list.

Priorities are High, Medium and Low, with red, blue and gray card tints. Existing Jira Highest/Lowest values appear as High/Low; viewing them does not change the Jira issue. Description is a single editor that mixes free text, checklists and local file or folder links. Long descriptions scroll in their own field. Drag its bottom handle or focus the handle and use the arrow keys to resize it. Use the writing spaces around checklist items and file groups to add notes. Empty insertion spaces are never saved as extra blank lines. Write notes normally, then click **Checklist** to insert checkbox items at the cursor; selecting note text first turns those lines into checklist items. Press Enter for the next item, or Enter on an empty item to return to notes. Checking an item crosses it out and moves it below unfinished items in that checklist. Blank lines stay as spacing, never empty checkboxes. Everything auto-saves and works offline. Notes and checkbox states sync in the Jira description as ordinary text and `- [ ]` / `- [x]` lines, so the mixed layout returns when reopening or using another installation. Description checklists are separate from Jira subtasks and the task’s own Done status.

Pasted HTTP/HTTPS and www links are clickable in descriptions, comments and recent comment previews. Edit description text directly; changes auto-save. Description URLs are clickable in their original position while editing, with no duplicate link list underneath, and sync to Jira as links. The two most recent cached Jira comments appear on each card. Subtasks sit inside their parent card and open separately when clicked. Completed subtasks are crossed out, sorted after unfinished subtasks, and hidden inside a collapsed **Completed subtasks (N)** section on the board and in the parent task popup. Expand that section to view or reopen them. They stay with the parent until it is marked Done, when the whole group moves to Done. Board bulk selection excludes hidden completed subtasks. Selecting a parent does not select its subtasks; each entry has its own bulk-selection checkbox.

Each task and subtask shows a circular count of full days since creation: green under 7 days, amber from 7–20 days, red after 20 days. Hover for the creation date. Jira tasks use their original Jira creation date; local tasks use their local creation date. If a legacy Jira creation date is unavailable, the tooltip identifies the first-tracked date used instead. **Days** sorts oldest first using the same timestamps. The indicators also work offline.

Fired reminders always sort first in their column, including Priority, Days and manual sorting. A fired subtask brings its parent group to the top and appears before other unfinished subtasks. Clearing or rescheduling the reminder restores the usual order. Other tasks follow High → Medium → Low, oldest first, in Priority mode; Days puts overdue tasks before other tasks, then sorts oldest first. Due dates alone do not override Priority. Due dates become overdue after the local due day ends; completed tasks do not become overdue.

Click a card's **Subtasks** header to collapse or expand its children. **Collapse all subtasks / Expand all subtasks** applies to the displayed cards. These choices are remembered on this device and do not change task order or Jira data. Hidden completed subtasks are excluded from bulk selection.

Use the **Dark / Light** button immediately before **Reminders** to switch themes. Your choice is remembered on this device and restored when you reopen the app. The initial theme can be set with `"theme": "light"` or `"theme": "dark"` in `config/ui.json`. Both themes retain task priorities, reminder highlights and uniform Area selection. The running desktop app icon and browser favicon follow this theme choice. macOS remembers the last icon for the next launch; Finder and the Windows executable keep the default light icon.

Right-click a task or nested subtask to open details, move it to Today, change status or priority, mark it Done or restore it, add a subtask, move a parent group to an Area, open WebJira, or delete the task with confirmation. The menu uses cached Jira options and the existing offline sync queue. Press Escape or click outside to dismiss; arrow keys move between actions.

Click a card to open its details. Use **Details: Right / Center**, or the layout button inside task details, to choose a side panel or centered popup. The choice is remembered on this device. Set the initial layout separately in `config/ui.json`:

```json
{
  "taskDetailsPosition": "right"
}
```

The same `config/ui.json` can set `statusOrder` (Inbox, Now, Parked, Almost Done, Done) and `priorityOrder` (Low, Medium, High). Task buttons and board controls follow these display orders; additional Jira statuses stay available after the listed ones.

Use `"center"` for a centered default. This display preference does not change the account configuration or its saved tasks. The Area switcher sits next to the app title and wraps below it in narrow windows. The sidebar below the title groups **New task** and **Jira sync** first, followed by **Today**, **Active**, and **Done**. The last group contains the theme switch, **Reminders**, **Overdue**, **Details** position, **Tags**, and **Update**. The board keeps the priority filters in a row next to its sort and search controls. Tag filters sit between the compact search field and the sorting and priority controls, in your chosen tag order, with two tags stacked in each column. Select multiple tags to show tasks that have every selected tag (AND). For example, Work and SmallTask show only items with both tags. Each task or subtask must have all selected tags itself; parent cards may remain for context, and unrelated subtasks are hidden. Click All to clear the selection. The selected count and checkmarks show which filters are active. Tag columns wrap on smaller screens. Jira workflow states are shown by board columns. Task status and task priority use click buttons. Existing task edits save automatically after a short pause, and clicking outside, closing the popup or opening a subtask saves pending changes first. The popup stays open if required fields or saving need attention. The open task is highlighted on the board. Reminder follows Comments. Reminder and Due date use the companion board’s compact calendar popover. Reminders have scrolling 12-hour and minute columns, AM/PM buttons, hour/minute nudges and typed time entry. Type a full date/time or select it, then click Done to apply; Escape or clicking outside discards the draft. New reminders start tomorrow at the current clock time. Due date uses the same calendar and dd/mm/yyyy entry without time controls. Each Clear button sits beside its date field. Local file references appear below the notes inside Description. Existing uploads appear below the editor under Jira files. Main task Jira IDs use a larger font than the IDs within nested subtasks.

Search matches independent words across task keys, titles, descriptions, labels, previously saved notes and updates, cached Jira comments and subtasks. A matching subtask brings up its parent card. Search uses the current Active/Done/Reminders/Overdue view and filters. **Reminders** clears the current filters and shows all entries with a reminder set, using the selected sort and their parent context. **Overdue** clears the current filters and lists unfinished tasks and subtasks whose due date is before today, with a total count on the button. Tasks due today, completed tasks and reminders without an overdue due date are excluded. Both views work with cached tasks offline. Notification permission is a separate button in Reminders. Supported examples:

- `KAN2 review` — punctuation-free key plus a word in the parent or subtask
- `"follow up" -cancelled` — an exact phrase with an exclusion
- `priority:high status:"In Progress"` — priority and workflow filters
- `label:home comment:"waiting for"` — a label and cached comment text
- `due:overdue`, `due:today`, `due:2026-10-31`, `has:comments`, `has:notes`, `is:subtask`, `is:pending`

**+ New task** opens Quick Add. Enter a title to create a task in the selected Area with Jira defaults. **More details** opens the full form with the title preserved. If the issue type needs another required field, the full form opens for you.

**Today** shows fired reminders, overdue tasks, and tasks due or planned for today in the selected Area. Right-click an unfinished task or subtask and choose **Move to Today** to plan it for the current day on this device. The plan expires at local midnight and preserves the Jira due date. Choose **Clear Today plan** from the same menu to remove the plan. Tasks that match several reasons appear once. Subtasks retain their parent for context.

After marking a task Done, changing its workflow or moving it, **Undo** is available for up to 15 seconds. The board holds those changes locally during that window before sending them to Jira. Undo can also restore the previous Today plan and a reminder cleared by an action.

**Cmd/Ctrl+F** or **/** focuses the board search. **Esc** clears it. Existing Jira comments become searchable after caching; comments saved here are searchable immediately while offline.

In comments, **Enter** saves and **Shift+Enter** starts a new line.

Drag files, folders or app bundles from Finder or File Explorer into Description, or use **Add files** to choose local items. On Windows, choose Files or Folder from the picker menu. File links collect below the last paragraph and above any following checklist items. Adding files preserves your selected text. The app saves absolute `file://` paths in Jira; contents stay on the computer. Clicking a link opens the original item. If the path is absent on another device, the app shows **file is missing on this device**. Drag across filenames or paths to select several references, then press Delete/Backspace or click **Delete selected**. Backspace at the start of the writing space after an attachment removes that attachment; Delete at the end of the writing space before it does the same. Cmd/Ctrl+Z restores removed references. Copying selected references copies their file URLs. Removing links keeps the original items. Native picking, dropped-item path resolution and opening require the desktop app. Paths sync through the usual offline queue; back up the actual files separately.

Existing uploaded Jira attachments remain accessible under **Jira files** below the description. There is no separate Attachments section or manual path-entry control. New files are added as local references using **Add files** or drag-and-drop.

## Install on this Mac

Requires Node.js 22.16+ and Apple's command-line developer tools to build:

```bash
npm install
npm run desktop
```

Open **Personal Jira Board** from Applications or Spotlight. It runs in its own window with a Dock icon, without a terminal or browser window. It includes Node and its runtime dependencies, so the installed app works independently of this checkout.

The installer writes `/Applications/Personal Jira Board.app` and copies the configured token into a private file in Application Support. Credentials are excluded from the app bundle. The older `PersonalTaskBoard.app` remains separate.

After changing the email or Jira URL, quit the installed app and run `npm run desktop` again. To build without installing, use `npm run desktop:build`. On another Mac, prefill the configuration and credentials before building, or enter the token through **Connect Jira**.

## Install on Windows

**Download the portable app.** On Windows 10 (22H2) or Windows 11, download the Windows ZIP for your PC from [GitHub Releases](https://github.com/anitrajpurohit28/PersonalJiraBoard/releases). Use the `win32-x64` ZIP for an Intel or AMD PC. Extract the entire ZIP to a folder you can write to, then double-click **PersonalTaskBoard.exe**. The app bundles Node.js and .NET. Install [Microsoft Edge WebView2 Evergreen Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) if it is missing.

**Build from source.** Install [Windows x64 Node.js 22.16 or later](https://nodejs.org/en/download), the [.NET SDK (8 or later)](https://dotnet.microsoft.com/download), and WebView2. From the repository root in Git Bash, run:

```bash
npm ci
npm run windows
```

`npm run windows` builds and opens the app. To build without opening it, use `npm run windows:build`. For later launches, run `npm run windows:start`. It opens `outputs/windows/win-x64/PersonalTaskBoard.exe` and prints the full executable path. Keep the entire output folder together when moving it.

On first launch, enter your Jira login email and full board URL, then paste your API token in **Connect Jira**. Select **Remember this token on this device** to reuse it next time. Windows builds open setup on a fresh PC even when the builder has a local `config/app.json`. To prefill a new installation for your own use, run `npm run windows:build -- -UseLocalAccount` with the files in [Configuration](#configuration). A saved Windows account takes precedence over the bundled settings.

To change the saved Windows account, close the app and run `npm run windows:start -- --setup` from the repository. You can also run `PersonalTaskBoard.exe --setup` from the portable folder. The app keeps the previous account’s local data separately.

Close the app before rebuilding so Windows can replace the executable in the standard output folder. See the [Windows guide](desktop/windows/README.md) for PowerShell commands, updates and local data.

## Run in a browser

Populate the files in [Configuration](#configuration), run `npm run dev` and open [localhost:3100](http://localhost:3100). `npm start` builds and runs the production version.

## App updates

Use **Update → Download update → Restart & update** in either desktop app. Pushing a commit to `main` triggers tested, versioned GitHub Releases for macOS (Apple Silicon/Intel) and Windows (x64/ARM64). Versions use the commit count, for example `1.0.9`. A local commit must be pushed and its release build must succeed before other installations can download it. The first app with the updater requires one manual installation.

For a private release repository, enter a fine-grained GitHub token with **Contents** set to **Read-only** when Update asks for access. Updates back up the current account and preserve account settings, credentials, local tasks, and queued offline changes. Official releases keep email/board URL in an external `PersonalJiraBoard/account.json`; on a fresh installation, setup asks for them. See [release setup and recovery](desktop/UPDATES.md).

## Planning tasks

- In **New task**, try `Call Sam tomorrow at 4pm` or `Send report every Friday at 9am`. Use `Call Sam remind me tomorrow at 4pm` or `Call Sam reminder tomorrow at 4pm` to fill the **Reminder** field. Review the detected schedule before creating the task. Use `due Jan 15` for a Jira due date when the issue type has that field. You can also set a schedule, duration and repeat pattern in task details. Each schedule field has its own **Clear** button. New tasks default to a duration of 30 minutes. The duration menu offers 15, 30, 45, 60, 90, and 120 minutes. Use **Clear** beside the duration to remove the saved value.
- **Calendar** shows Today, month, week and three-day views. **Today** is a single-day hourly timeline. Reminders fire separately from the calendar entries. Drag a task between time slots to change its start time. In a task view, click **Show calendar**, then drag a task or subtask onto the day or time slot you want. You can also drag over the sidebar’s **Calendar** button to open the calendar pane. Use **Table** for a compact list and **Saved filters** to reuse your current view, search and filters.
- **Upcoming** lists planned work by day for the next 7, 14, or 30 days. Drag a task to another day or create a task directly under a date. **Reports → Goals** tracks daily and Monday-start weekly completions for the selected Area. Goal targets stay on this device.
- A task can repeat with its scheduled date and start time blank. It appears as an all-day task on its first matching day. Select a date in Calendar or Upcoming before choosing **Delete this occurrence** to remove that date only. **Delete entire series** removes occurrences from the selected date onward, starting no earlier than today. Earlier occurrences and completed history are kept. Completing a recurring task saves that occurrence in Done. The next occurrence appears after the Undo window while the board is open. Repeat rules stay on this device. Scheduled dates, start times, and durations sync with Jira when you approve sync. Add an optional [Jira date-time field](https://support.atlassian.com/jira-software-cloud/docs/add-custom-fields-to-your-project/) named **Scheduled start** to the Task and Subtask screens before syncing if you want the start time displayed in Jira. If you add this field later, subsequent schedule edits populate it. Jira also stores the schedule as issue data for recovery on another device.
### Google Calendar one-time setup

1. **Choose your Google Cloud project.** Open the console and pick the project that contains your service account. Create a project if you’re starting from scratch. [Open Google Cloud Console](https://console.cloud.google.com/)
2. **Enable the Google Calendar API.** With the same project selected, click **Enable** to let the service account use Calendar. [Open Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com)
3. **Download a service account JSON key.** Open **IAM & Admin → Service Accounts**. Create a service account if you haven’t already, then click its email. Choose **Keys → Add key → Create new key → JSON → Create**. Save the downloaded key privately. Copy the service account’s email for the sharing step. It ends in `.iam.gserviceaccount.com` and appears as `client_email` in the key. [Open Service Accounts](https://console.cloud.google.com/iam-admin/serviceaccounts)
4. **Create a dedicated calendar.** In Google Calendar on your computer, choose **Other calendars → + → Create new calendar**, name it **Personal Jira Board**, and click **Create calendar**. This is where your scheduled tasks will appear. [Open Google Calendar](https://calendar.google.com/)
5. **Give the service account permission to edit events.** In the new calendar’s **Settings and sharing**, find **Shared with** or **Share with specific people or groups**. Add the service account email, choose the permission that lets it make changes to events, and click **Send**. [Google Calendar sharing help](https://support.google.com/calendar/answer/37082)
6. **Copy the Calendar ID and connect.** In the same calendar’s settings, open **Integrate calendar** and copy the full **Calendar ID**. In this board, choose **Calendar → Google Calendar**, choose the service account JSON, paste the Calendar ID, then click **Import and sync**. If the JSON already contains `calendar_id`, you can leave the Calendar ID field blank.
7. **Verify the connection.** Look for **Task sync is on** in the board. Schedule a test task and look for it on the dedicated Google calendar.

If **Add key** is missing or blocked, first check that you opened the service account’s **Keys** tab. A Google Cloud administrator can check your permission to create keys and whether your organization allows key creation. Google Workspace admins can also restrict calendar sharing. [Google’s key setup help](https://docs.cloud.google.com/iam/docs/keys-create-delete) · [Google’s calendar sharing help](https://support.google.com/calendar/answer/37082)

The board also accepts a Google `authorized_user` credential file with a refresh token previously granted the `calendar.events.readonly`, `calendar.app.created`, and `calendar.calendarlist.readonly` scopes. A downloaded [Desktop OAuth client JSON](https://developers.google.com/identity/protocols/oauth2/native-app) identifies the application and requires separate account consent. If Google reports `403 access_denied` for an app in Testing, its Google Cloud project must allow that account under **Google Auth Platform → Audience → Test users**. Calendar refresh tokens for an external app in Testing typically expire after seven days. Service account setup uses the calendar sharing permission instead. [Google OAuth documentation](https://developers.google.com/identity/protocols/oauth2)

Task titles and schedules sync automatically to the selected calendar. With an authorized user credential, the board creates a separate Google task calendar and shows events from your primary calendar. Clearing a start time makes a mirrored event all-day. Clearing the scheduled date removes the event. Google Calendar works in Local Mode and while Jira sync is on hold. The imported credential stays in the board’s private app data.

## Sync and local data

- Connect while online to cache your Jira board, account and required task fields. You can work offline with the cached board or turn on **Local Mode** before connecting. Offline, you can create and edit tasks and subtasks, change priorities and workflow status, add comments, attach files and link issues while offline. There is no assignee control: tasks created or edited here are assigned to your configured account.
- Task details open from the local cache. Opening an uncached issue can fetch its fields or activity once, while the draft stays available for editing.
- Changes are saved on this device before syncing. The Jira status button shows **Saved on this device**, **Synced to Jira**, or **Needs attention**. Open it to review pending changes, **Sync now**, pause, or reconnect. Saved Jira edits trigger an upload. **Sync now** also fetches the latest board from Jira. An idle board uses the local cache. Pending changes survive a restart and can retry when the network returns.
- **Needs attention** takes you directly to a blocked or uncertain change. A task’s **Sync needs attention** button opens its own entry. Unrelated Jira edits are merged. Conflicting shared fields are held for review; you can keep your changes or discard them. If Jira may have accepted a creation, comment or upload before a connection failed, the app checks its saved marker or file content before retrying. Unconfirmed results require review instead of blindly repeating the request.
- New subtasks append at the bottom of their parent’s list. Add subtasks from their parent task and rename them directly in the parent's details. Titles save automatically, including when you click away. Subtasks use the compact `Jira ID | description` layout. Click a Jira ID to open its details in this app, or **WebJira** to open the issue on the Jira website. Subtasks are created after their parent has synced. Status changes and bulk actions use Jira workflow permissions. Jira may reject a cached field or transition if its configuration changes while you are offline; the saved change remains in the queue for review.
- New file references store paths only; the original files stay on the device. Existing Jira attachments must be downloaded once to be available offline. Existing comments and task details become available offline after loading. Card previews reflect local comment edits and updates fetched during sync.
- Deletion permanently removes selected Jira issues after confirmation and successful sync. Unselected subtasks are never deleted implicitly. Pending deletions remain in the sync queue, where they can be discarded before being sent.
- A board URL includes unassigned issues and subtasks; a site-only URL limits issues to those assigned to or reported by you. This tool covers tasks, subtasks, shared fields, workflow, comments, attachments and issue links. Backlogs, sprint planning and reports remain in Jira.
- Priority sorting uses High → Medium → Low, oldest-created first within each priority, regardless of due dates and reminders. The same sorting applies in Active, Done, Reminders and Overdue. Days sorting keeps overdue tasks and fired reminders first, then oldest tasks. Drag cards or subtasks to save a manual order on this device. Click the selected Priority or Days button again to return to your manual order. Click either option to enable automatic sorting.
- Set reminders directly in task details. A fired reminder colors the whole task red, including nested subtasks, until you clear the reminder or choose another time. Marking a task Done clears its reminder, including bulk completion and changes synced from Jira. Reopening it does not restore the old reminder. Restarting and ordinary edits leave active reminders intact. Reminders remain listed after firing. Previously saved private notes and updates are preserved. Reminders stay on this device and are preserved during Jira sync. Offline files and queued changes belong to this installation; they do not transfer automatically between computers.

Existing data stays under `~/Library/Application Support/PersonalTaskBoard/data/<configuration>`. The offline workspace, cached files, private credentials and creation receipts live under `PersonalTaskBoard/private/<configuration>`. The macOS app's generated runtime is separate, under `PersonalJiraBoard/runtime`. Windows groups data, credentials, account settings, runtime files, backups and logs under `%LOCALAPPDATA%\PersonalJiraBoard`.

## Logs

Browser runs on Mac write to `logs/browser.log` in the checkout and show the same messages in the terminal. Mac desktop apps built from the checkout write to `logs/app.log`, and their updater writes to `logs/updates.log`. Downloaded Mac releases use `~/Library/Application Support/PersonalJiraBoard/logs/`. Windows desktop and browser runs use `%LOCALAPPDATA%\PersonalJiraBoard\logs\`.

Git tracks only `logs/.gitignore`. Generated logs stay on your device.

## Code map

- `app/`: dashboard UI and local HTTP routes
- `lib/`: Jira field mapping, sync and task rules
- `db/`: local database schema and updates
- `local/`: Jira API connection, durable offline queue, cached files and private credential storage
- `config/`: account settings
- `desktop/`: macOS and Windows packaging
- `scripts/`: browser launcher
- `tests/`: task, Jira and sync checks

Validate with `npm test`, `npm run lint`, `npm run typecheck` and `npm run build`.


Use **Tags** to create, rename or delete your own tags and assign an optional shortcut (one letter, number, `-` or `=`). Open a task or subtask and click its tag buttons, or press **Cmd + key** on Mac / **Ctrl + key** on Windows to toggle its tag assignment. On the board, the same shortcut toggles the tag filter. Use **Ctrl+N** for New task, **Ctrl+T** for Today, **Ctrl+A** for Active, **Ctrl+D** for Done and **Ctrl+R** for Reports. With a text field focused, **Ctrl+A** keeps its normal editing behavior. Cmd/Ctrl+F focuses search. For tags assigned T, D or R, use Cmd on Mac to toggle its board filter, or pick a different key in Tags. Inside a task editor, assigned tag shortcuts work as usual. Standard cut, copy, paste, select-all, undo and quit shortcuts remain reserved. Browser-reserved shortcuts may not reach a web page; use the installed app for Cmd+W.

Tags can also be selected while creating a task. New subtasks start with all of their parent’s labels selected, including subtasks added alongside a new parent. You can change or clear the inherited tags before saving. This works offline and syncs to Jira, including boards where Labels can only be set after creation; later changes to the parent’s labels do not overwrite its subtasks’ tags. They appear on cards; click a card tag or the tag filter above the board to filter tasks, or search with `tag:work`, `tag:"personal finance"`, or `has:tags`. A matching subtask keeps its parent context. Tag names may contain spaces. Names and shortcut keys must be unique. In **Tags**, use the **↑ / ↓** buttons to choose a custom order, or **Sort A–Z** for alphabetical order. The order saves automatically and is used in every task and subtask, on card tags, and in the board tag filters. New tags are added at the bottom; renaming a tag keeps its chosen position. The order is kept across restarts and works offline.

Tags are the task editor’s single control for Jira Labels. Existing task tags migrate automatically while preserving labels already in Jira. Tag assignment, removal, rename and deletion work offline and enter the durable sync queue; reconnecting applies only the affected labels. Label changes made directly in Jira return to the app. Spaces in tag names become underscores in Jira labels; display names remain intact. The complete tag list, including unused tags, is backed up as an account property for the configured Jira board. Connecting the same account and board on a fresh installation restores the tag list and issue-label assignments. Shortcuts and chosen display order remain on each device. Areas sync through the Jira Area dropdown when configured; reminders remain local. The local database (`personal_tags` and `personal_task_tags`) caches tags and retains shortcuts, ordering and assignments while offline. Renaming a tag changes its label on this board’s cached tasks; deleting a tag removes that label and the catalog entry, keeping the tasks and other labels intact. For scoped API tokens, tag-list recovery also needs read:user.property:jira and write:user.property:jira.

## Task sounds

Marking a task or subtask Done plays a single triangle-bell strike with a natural decay after the change is saved locally. A newly fired reminder plays a triangle bell ringing for exactly 15 seconds once, remains set/red, and stays first until cleared, rescheduled or completed. Opening the app or refreshing existing Done tasks does not play completion sounds. The app must be open and the computer awake for reminders to fire. Native macOS/Windows playback uses bundled WAV files and works offline; browser playback unlocks on the first click or key press, with a blocked reminder held until that interaction. Sounds use the normal system output and volume. Regenerate the bundled sounds with `node scripts/render-task-sounds.mjs` after changing their patterns in `lib/task-sounds.mjs`.

Windows uses Node SQLite instead of workerd for Windows 10 compatibility; macOS retains the existing runtime (macOS 13.5 or later). Existing cached databases are reused. Windows native execution must still be checked on a Windows PC.
