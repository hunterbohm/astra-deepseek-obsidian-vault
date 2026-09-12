# Prompts for your own vault

These are reusable prompts adapted from the recording plan. They are not a transcript of the recorded conversation. Change the preferences before using them.

## Adapt the download

```text
This is a copy of the demo Obsidian vault. Start by reading its templates, plugin settings and System runtime to understand how records are created and connected.

Ask me what I need from daily planning, projects, relationships, notes and review. Propose the smallest changes that fit my answers. Preserve note IDs, authored writing and relationships. Keep scheduled work dates separate from deadlines. Do not read Journal unless I explicitly include it.

Show the proposed changes before implementing them. Work in this copy, keep a backup, and test one connected workflow in Obsidian after each change.
```

## Design a fresh vault

```text
I want to design an Obsidian vault around how I actually work. Use grill-with-docs if available to ask about my preferences and document the decisions.

My starting preferences are PARA for organization, GTD for commitments, daily and weekly notes, and a journal where I can write freely. I want areas, projects, clients, contacts, meetings and resources. My selected plugins are TaskNotes, QuickAdd, Templater, Periodic Notes and Dataview.

Question what does not fit. Agree where each record lives, how it is created, and how it connects to the rest. Keep scheduled dates separate from deadlines. Decide how recurrence, waiting work and past daily notes behave. Walk through an ordinary day before we build anything.
```

## Turn the decisions into work

```text
Use to-spec to write the agreed design and how we will check it. Show me the spec before moving on.

After I approve it, use to-tickets to break it into working sections. Include dependencies, file ownership, the creation command, template, view and checks for each section. Keep build tickets outside personal task records. Let me review the breakdown before implementation.
```

## Build and review

```text
Implement the approved section and review it against the spec. If using workers, give each a fresh context, an explicit ticket and non-overlapping file ownership. Preserve other changes. Verify the actual model/provider before dispatching work; an alias alone is not evidence of which model ran.

Check the result in Obsidian, including one creation-and-edit workflow. Report what passed and what has not been checked. Update the design if an accepted decision changes, then continue through the approved work.
```

The recorded setup used Astra for design/review and Pi workers routed through `opencode-go/deepseek-flash`, identified as DeepSeek V4.1 Flash. You can apply the same planning process with other available tools. That alias and provider access do not come with this download.

## Use the context

```text
Prepare me for the Alder intake walkthrough using the linked project, contact, meeting and relevant resources. Cite the notes you use and say what is missing. Do not invent a past meeting or a budget. Do not read Journal.
```

For a completed meeting of your own:

```text
Read the meeting note I select and propose its follow-up actions. Link each proposal to its evidence. Let me choose which become tasks, then use the vault's existing task-creation workflow.
```
