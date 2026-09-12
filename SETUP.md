# Open the vault

1. Clone the repository with `git clone https://github.com/hunterbohm/astra-deepseek-obsidian-vault.git`. Keep the hidden `.obsidian` folder inside **Demo Vault**; it contains the settings, plugins and theme. On macOS, Command+Shift+Period shows hidden files in Finder.
2. Install desktop Obsidian from https://obsidian.md/download . The bundled plugins require Obsidian 1.13.0 or newer.
3. In Obsidian's vault switcher, choose **Open folder as vault**, then select **Demo Vault**, not the repository root. Keep this as a separate vault while trying it.
4. Allow community plugins for this vault. Under Settings → Community plugins, check that TaskNotes, QuickAdd, Templater, Periodic Notes and Dataview are enabled.
5. Open Templater settings. Enable **Trigger Templater on new file creation** and **Enable startup templates**. These switches are stored per device, so the repository cannot enable them for you. Leave system commands off. The template folder should be `System/Templates`, the user script folder `System/Scripts`, and the startup template `System/Templates/startup.md`.
6. In Dataview settings, enable JavaScript queries. Appearance should use Minimal and enable the `demo-dashboards` and `demo-ui` CSS snippets.
7. Close and reopen this vault so the startup template runs. Use QuickAdd's **Daily** command from the command palette to open today's page. Use QuickAdd for creating notes; the templates depend on the capture workflow and are not standalone paste-in templates.

## Try one connected workflow

Open Projects and select Improve customer intake. Follow the client and contact links. Open Tasks and inspect the existing actions.

Use QuickAdd: Task to create a clearly named test action. Schedule it for today, open today's Daily page, then complete it through the task controls. Check that Tasks and the related project agree. Open Weekly Review and try its tabs. Keep this work in your cloned copy.

QuickAdd also provides Area, Project, Client, Contact, Meeting, Resource, Inbox Note, Journal Fragment and Weekly commands. The command names are easier to carry between computers than custom hotkeys.

## If a page is blank or a button does nothing

- Seeing a `dataviewjs` block: switch to Reading view or Live Preview and check Dataview JavaScript queries.
- Missing runtime or initialization message: check the two Templater switches, script folder and startup template, then reopen the vault.
- A template asks for missing capture context: create the note through its QuickAdd command. Do not copy a rendered note to make a new record; it would duplicate its ID.
- Plain-looking pages: check Minimal and both CSS snippets.
- Few tasks under Today: the supplied tasks use the recording dates. Create or reschedule a test task for today. Past daily pages preserve observed history; they are not supposed to invent a complete past from today's task state.

The installed plugin versions are listed in TOOLS.md. Keep a copy of your clone before updating them or making structural changes.

## Make it yours

Create your own areas and a project through QuickAdd, then add a few actions. Use the existing archive controls for sample projects as you replace them. Keep IDs, System files and plugin field mappings intact unless you are deliberately changing the implementation.

Back up the whole Demo Vault folder, including `.obsidian` and `System`. To test recovery, extract or copy that backup into a separate folder and open it as a separate vault. Seeing a ZIP file alone does not verify a restore.
