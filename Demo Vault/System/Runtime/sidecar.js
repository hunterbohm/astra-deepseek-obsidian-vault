"use strict";

/**
 * System/Data sidecar: the explicit serialization boundary for demo
 * implementation bookkeeping that must not persist in human notes.
 *
 * Human notes stay ordinary Markdown: no `<!-- demo:... -->` region
 * delimiters, tab-state markers, history markers, initialization markers, or
 * page-layout markers are written to disk. The pure render/parse helpers may
 * keep working with those comments in their logical representation; this
 * module splits that representation into the comment-free physical note and
 * one JSON sidecar under System/Data that records the owned generated
 * regions, the initialization marker, creation metadata, and page state.
 *
 * Reads merge the sidecar back into the logical representation so existing
 * parsers, views and tests keep their behavior. A missing or corrupt sidecar
 * is reported, never treated as successful initialization or as empty data.
 * An edited/unrecognized generated region fails closed: it is not rewritten
 * and its comments are not re-injected.
 */

const taskViews = require("./taskViews.js");

const SIDECAR_VERSION = 1;

const MARKER_PATTERN =
  /<!-- demo-template kind=([a-z-]+) version=(\d+) record=([0-9a-fA-F-]+) -->/;
const PROJECTS_VIEW_PATTERN = /<!--\s*demo-projects-view:\s*(cards|table|board)\s*-->/;

/**
 * Every recognized demo implementation comment line. Removing these is the
 * physical projection of the logical note; comments outside this set are
 * authored content and must never be touched.
 */
const COMMENT_LINE_PATTERNS = Object.freeze([
  /^[ \t]*<!-- demo-template kind=[a-z-]+ version=\d+ record=[0-9a-fA-F-]+ -->[ \t]*\r?\n?/gm,
  /^[ \t]*<!--\s*demo-projects-view:[^>]*-->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:record-view:(?:start|end) -->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:record-tab:[a-z-]+ -->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:tasks-view:(?:start|end) -->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:tasks-view-state:[\s\S]*?-->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:daily-tasks:(?:start|end) -->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:daily-meetings:(?:start|end) -->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:daily-journal:(?:start|end) -->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:history day=\d{4}-\d{2}-\d{2} -->[ \t]*\r?\n?/gm,
  /^[ \t]*<!-- demo:weekly-review:(?:start[^>]*|end) -->[ \t]*\r?\n?/gm,
]);

/** Region ids in page order. */
const REGION_ORDER = Object.freeze([
  "daily-tasks",
  "daily-meetings",
  "daily-journal",
  "tasks-view",
  "record-view",
  "weekly-review",
]);

const REGION_DEFS = Object.freeze({
  "daily-tasks": {
    pattern: /<!-- demo:daily-tasks:start -->[\s\S]*?<!-- demo:daily-tasks:end -->/,
  },
  "daily-meetings": {
    pattern: /<!-- demo:daily-meetings:start -->[\s\S]*?<!-- demo:daily-meetings:end -->/,
  },
  "daily-journal": {
    pattern: /<!-- demo:daily-journal:start -->[\s\S]*?<!-- demo:daily-journal:end -->/,
  },
  "tasks-view": {
    pattern: /<!-- demo:tasks-view:start -->[\s\S]*?<!-- demo:tasks-view:end -->/,
  },
  "record-view": {
    pattern: /<!-- demo:record-view:start -->[\s\S]*?<!-- demo:record-view:end -->/,
  },
  "weekly-review": {
    pattern: /<!-- demo:weekly-review:start[^>]*-->[\s\S]*?<!-- demo:weekly-review:end -->/,
  },
});

/** Optional demo frontmatter keys whose empty value is not worth showing. */
const OPTIONAL_FIELDS = Object.freeze({
  task: ["area", "client", "contacts", "meeting", "origin"],
  project: ["client", "contacts", "origin", "outcome", "completion_criteria"],
  area: ["origin"],
  client: ["website", "primary_contacts", "origin"],
  contact: ["company", "role", "email", "phone", "origin"],
  meeting: ["client", "projects", "participants", "origin"],
  resource: ["url", "areas", "projects", "clients", "contacts", "topics", "origin"],
  note: ["areas", "projects", "clients", "contacts", "origin"],
  journal: ["areas", "projects", "clients", "contacts", "origin"],
  daily: [],
  weekly: [],
});

/** @param {unknown} value */
function isEmptyOptional(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Remove empty optional demo fields from a physical frontmatter object. Native
 * TaskNotes fields are never in these sets.
 * @param {Record<string, unknown>} frontmatter
 * @param {unknown} type
 */
function stripEmptyOptionalFields(frontmatter, type) {
  const fields = OPTIONAL_FIELDS[String(type)] || [];
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(frontmatter, field) && isEmptyOptional(frontmatter[field])) {
      delete frontmatter[field];
    }
  }
  return frontmatter;
}

/** @param {string} id */
function recordsKey(id) {
  return "id:" + String(id);
}

/** @param {string} path */
function pageKey(path) {
  return "path:" + String(path);
}

/** @param {string} content */
function extractFrontmatterId(content) {
  const text = String(content);
  if (!text.startsWith("---")) return null;
  const end = text.indexOf("\n---", 3);
  if (end === -1) return null;
  const match = text.slice(3, end).match(/^id:[ \t]*["']?([0-9a-fA-F-]{8,})["']?[ \t]*$/m);
  return match ? match[1] : null;
}

/** @param {string} content */
function extractFrontmatterType(content) {
  const text = String(content);
  if (!text.startsWith("---")) return null;
  const end = text.indexOf("\n---", 3);
  if (end === -1) return null;
  const match = text.slice(3, end).match(/^type:[ \t]*["']?([A-Za-z-]+)["']?[ \t]*$/m);
  return match ? match[1] : null;
}

/**
 * Remove internal creation metadata from a physical top-level frontmatter
 * block. These values live in the sidecar and must never be inferred from
 * filesystem mtimes.
 * @param {string} content
 * @returns {{ content: string, created: { day: string, timezone: string } | null }}
 */
function takeInternalFrontmatter(content) {
  const text = String(content);
  if (!text.startsWith("---")) return { content: text, created: null };
  const end = text.indexOf("\n---", 3);
  if (end === -1) return { content: text, created: null };
  const head = text.slice(0, end);
  const tail = text.slice(end);
  /** @type {{ day: string, timezone: string } | null} */
  let created = null;
  /** @type {string[]} */
  const kept = [];
  for (const line of head.split("\n")) {
    const day = line.match(/^created_day:[ \t]*["']?([0-9]{4}-[0-9]{2}-[0-9]{2})["']?[ \t]*$/);
    const zone = line.match(/^created_timezone:[ \t]*["']?([^"'\s]+)["']?[ \t]*$/);
    if (day) {
      created = Object.assign(created || { day: "", timezone: "" }, { day: day[1] });
      continue;
    }
    if (zone) {
      created = Object.assign(created || { day: "", timezone: "" }, { timezone: zone[1] });
      continue;
    }
    kept.push(line);
  }
  if (!created) return { content: text, created: null };
  return { content: kept.join("\n") + tail, created: created };
}

/** @param {string} content */
function stripComments(content) {
  let out = String(content);
  for (const pattern of COMMENT_LINE_PATTERNS) out = out.replace(pattern, "");
  return out;
}

/** @param {string} content */
function containsImplementationComments(content) {
  const text = String(content);
  return COMMENT_LINE_PATTERNS.some((pattern) => new RegExp(pattern.source, pattern.flags).test(text));
}

/**
 * Split a logical note into its comment-free physical content and the
 * bookkeeping that belongs in the sidecar.
 * @param {string} logical
 * @returns {{ physical: string, regions: Record<string, { logical: string, inner: string }>, marker: boolean, layout: string | null }}
 */
function splitContent(logical) {
  const text = String(logical);
  /** @type {Record<string, { logical: string, inner: string }>} */
  const regions = {};
  for (const id of REGION_ORDER) {
    const match = text.match(REGION_DEFS[id].pattern);
    if (match) regions[id] = { logical: match[0], inner: stripComments(match[0]) };
  }
  const marker = MARKER_PATTERN.test(text);
  const layout = text.match(PROJECTS_VIEW_PATTERN);
  return { physical: stripComments(text), regions, marker, layout: layout ? layout[1] : null };
}

/** @param {string} content @param {string} id */
function hasRegion(content, id) {
  return REGION_DEFS[id] ? REGION_DEFS[id].pattern.test(String(content)) : false;
}

/** @param {string} text @param {string} needle @returns {number} unique index or -1/-2 */
function uniqueIndexOf(text, needle) {
  if (!needle) return -1;
  const first = text.indexOf(needle);
  if (first === -1) return -1;
  if (text.indexOf(needle, first + 1) !== -1) return -2;
  return first;
}

/** @param {string} text @param {number} index */
function lineEndIndex(text, index) {
  const nl = text.indexOf("\n", index);
  return nl === -1 ? text.length : nl + 1;
}

/**
 * Locate a zero-length generated span for a region whose recorded inner
 * content is empty. Only a whitespace-only span between the structural anchor
 * and the next structural boundary qualifies, so injecting the logical region
 * can never displace authored content. Anything else fails closed (`null`).
 * @param {string} physical @param {string} id
 * @returns {{ start: number, end: number } | null}
 */
function emptySpanAtAnchor(physical, id) {
  const text = String(physical);
  /** @type {{ start: number, end: number } | null} */
  let span = null;
  /**
   * @param {string} anchor @param {string[]} untils
   * @returns {{ start: number, end: number } | null}
   */
  const afterLine = (anchor, untils) => {
    const at = text.indexOf(anchor);
    if (at === -1) return null;
    const start = lineEndIndex(text, at + anchor.length);
    let end = text.length;
    for (const marker of untils) {
      const found = text.indexOf(marker, start);
      if (found !== -1 && found < end) end = found;
    }
    return { start, end };
  };
  if (id === "record-view") {
    for (const anchor of [
      "![[System/Views/Record Dashboard.md]]",
      "![[System/Views/Area Dashboard.md]]",
    ]) {
      span = afterLine(anchor, ["\n## "]);
      if (span) break;
    }
  } else if (id === "daily-meetings" || id === "daily-journal") {
    span =
      id === "daily-meetings"
        ? afterLine("\n## Meetings", ["\n## Journal", "\n## scratch"])
        : afterLine("\n## Journal", ["\n## scratch"]);
  } else {
    return null;
  }
  if (!span) return null;
  return text.slice(span.start, span.end).trim() === "" ? span : null;
}

/** @param {string} content @param {string} line */
function appendLine(content, line) {
  const text = String(content);
  if (text.includes(line)) return text;
  let out = text;
  if (!out.endsWith("\n")) out += "\n";
  if (!out.endsWith("\n\n")) out += "\n";
  return out + line + "\n";
}

/** @param {Record<string, any>} doc */
function markerComment(doc) {
  const kind = String(doc.kind || "");
  const id = String(doc.recordId || doc.id || "");
  if (!kind || !id) return "";
  return "<!-- demo-template kind=" + kind + " version=1 record=" + id + " -->";
}

/** @param {unknown} kind */
function defaultRecordTab(kind) {
  if (kind === "client") return "projects";
  if (kind === "area") return "overview";
  return "tasks";
}

/**
 * Canonical generated regions for a document that has not been split yet
 * (comment-free template output). The sidecar records them on the first
 * runtime write; reads need them to keep the logical parsers working.
 * @param {Record<string, any>} doc
 */
function defaultRegions(doc) {
  const kind = String(doc.kind || "");
  /** @type {Record<string, { logical: string, inner: string }>} */
  const regions = {};
  const add = (id, logical) => {
    regions[id] = { logical: logical, inner: stripComments(logical) };
  };
  if (kind === "daily") {
    add("daily-tasks", taskViews.dailyTasksRegion());
    add(
      "daily-meetings",
      [
        "<!-- demo:daily-meetings:start -->",
        "",
        "## Meetings",
        "",
        "![[System/Views/Daily Meetings.md]]",
        "",
        "<!-- demo:daily-meetings:end -->",
      ].join("\n")
    );
    add(
      "daily-journal",
      [
        "<!-- demo:daily-journal:start -->",
        "",
        "## Journal",
        "",
        "![[System/Views/Daily Journal.md]]",
        "",
        "<!-- demo:daily-journal:end -->",
      ].join("\n")
    );
  } else if (kind === "project" || kind === "contact" || kind === "client" || kind === "area") {
    add(
      "record-view",
      taskViews.renderRecordRegion({
        recordId: String(doc.recordId || doc.id || ""),
        tab: defaultRecordTab(kind),
      })
    );
  } else if (kind === "tasks-page") {
    add(
      "tasks-view",
      taskViews.renderRegion({
        bases: [
          taskViews.dashboardViewPath(taskViews.TASKS_DASHBOARD_ID, taskViews.TODAY_OVERDUE_VIEW_ID),
          taskViews.dashboardViewPath(taskViews.TASKS_DASHBOARD_ID, taskViews.TODAY_TODAY_VIEW_ID),
        ],
      })
    );
  }
  return regions;
}

/**
 * Merge sidecar bookkeeping back into the logical representation for reads.
 * Regions that no longer match their recorded physical content are left
 * comment-free (fail closed) so parsers report a conflict instead of deleting
 * writing.
 * @param {string} physical
 * @param {Record<string, any>} doc
 * @returns {{ content: string, detached: string[] }}
 */
/**
 * Try to apply one recorded region to the physical text. Returns the new text,
 * or null when the physical content does not match the recorded span.
 * @param {string} text @param {string} id @param {Record<string, any>} region
 * @returns {string | null}
 */
function applyRegion(text, id, region) {
  if (!region || !region.logical) return null;
  if (String(region.inner || "").trim() !== "") {
    const at = uniqueIndexOf(text, region.inner);
    if (at < 0) return null;
    return text.slice(0, at) + region.logical + text.slice(at + region.inner.length);
  }
  // An empty recorded region has no bytes to match, so it is restored only
  // where the generated span is verifiably zero-length. A page edited inside
  // that span is left comment-free and reported, never consumed.
  const span = emptySpanAtAnchor(text, id);
  if (!span) return null;
  return (
    text.slice(0, span.start) +
    region.logical +
    "\n" +
    text.slice(span.end).replace(/^\n+/, "\n")
  );
}

/**
 * True when every recorded region in `regions` is present in `physical`.
 * @param {string} physical @param {Record<string, any> | null | undefined} regions
 */
function regionsMatchPhysical(physical, regions) {
  if (!regions || typeof regions !== "object") return false;
  let seen = 0;
  for (const id of REGION_ORDER) {
    const region = regions[id];
    if (!region || !region.logical) continue;
    seen += 1;
    if (String(region.inner || "").trim() !== "") {
      if (uniqueIndexOf(physical, region.inner) < 0) return false;
    } else if (!emptySpanAtAnchor(physical, id)) {
      return false;
    }
  }
  return seen > 0;
}

/** @param {unknown} a @param {unknown} b */
function sameRegions(a, b) {
  return JSON.stringify(a || null) === JSON.stringify(b || null);
}

/**
 * Merge the current (and any recoverable previous) region set back into the
 * physical note. A failed note write leaves the new regions plus the region set
 * that still matches the committed bytes, so a reload reads the old tab and a
 * supported retry succeeds instead of reporting a false conflict.
 * @param {string} physical
 * @param {Record<string, any>} doc
 * @returns {{ content: string, detached: string[] }}
 */
function mergeContent(physical, doc) {
  let out = String(physical);
  /** @type {string[]} */
  const detached = [];
  const current = doc && doc.regions && typeof doc.regions === "object" ? doc.regions : {};
  const previous = doc && doc.previous && typeof doc.previous === "object" ? doc.previous : {};
  for (const id of REGION_ORDER) {
    if (!current[id] && !previous[id]) continue;
    let next = applyRegion(out, id, current[id]);
    if (next == null) next = applyRegion(out, id, previous[id]);
    if (next == null) {
      detached.push(id);
      continue;
    }
    out = next;
  }
  if (doc && doc.marker) out = appendLine(out, markerComment(doc));
  if (doc && doc.meta && doc.meta.layout) {
    out = appendLine(out, "<!-- demo-projects-view: " + doc.meta.layout + " -->");
  }
  return { content: out, detached };
}

/**
 * One JSON sidecar under System/Data. All persistence goes through here so a
 * single write queue keeps concurrent splits from clobbering each other.
 * @param {{ read: (path: string) => Promise<string>, write: (path: string, content: string) => Promise<void>, exists: (path: string) => Promise<boolean>, path: string }} io
 */
function createSidecarStore(io) {
  /** @type {{ version: number, documents: Record<string, Record<string, any>> } | null} */
  let data = null;
  let loaded = false;
  /** @type {Record<string, Record<string, any>> | null} */
  let durable = null;
  /** @type {Error | null} */
  let loadFailure = null;

  /** @param {Record<string, Record<string, any>> | null | undefined} value */
  function cloneDocuments(value) {
    return JSON.parse(JSON.stringify(value || {}));
  }
  /** @type {Promise<unknown>} */
  let queue = Promise.resolve();

  async function load() {
    if (loaded) return data;
    // A corrupt or unreadable sidecar is a durable, visible failure: it is
    // never replaced by an empty store, and every later read/write rejects
    // until the file is repaired.
    if (loadFailure) throw loadFailure;
    if (!(await io.exists(io.path))) {
      data = { version: SIDECAR_VERSION, documents: {} };
      durable = cloneDocuments(data.documents);
      loaded = true;
      return data;
    }
    let raw;
    try {
      raw = await io.read(io.path);
    } catch (error) {
      const failure = new Error(
        "sidecar-read-failed: " + (error && error.message ? error.message : String(error))
      );
      /** @type {any} */ (failure).code = "sidecar-read-failed";
      loadFailure = failure;
      throw failure;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      parsed = null;
    }
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.documents !== "object" ||
      parsed.documents === null
    ) {
      const failure = new Error("corrupt-sidecar: " + io.path);
      /** @type {any} */ (failure).code = "corrupt-sidecar";
      loadFailure = failure;
      throw failure;
    }
    if (Number(parsed.version) !== SIDECAR_VERSION) {
      const failure = new Error(
        "unsupported-sidecar-version: " + io.path + " (found " + String(parsed.version) + ")"
      );
      /** @type {any} */ (failure).code = "unsupported-sidecar-version";
      loadFailure = failure;
      throw failure;
    }
    data = { version: SIDECAR_VERSION, documents: parsed.documents };
    durable = cloneDocuments(data.documents);
    loaded = true;
    return data;
  }

  function snapshot() {
    return data || { version: SIDECAR_VERSION, documents: {} };
  }

  /** @param {string} key */
  function get(key) {
    return snapshot().documents[key] || null;
  }

  /** @param {string} key @param {Record<string, any>} doc */
  function set(key, doc) {
    snapshot().documents[key] = doc;
  }

  /** @param {string} key */
  function remove(key) {
    delete snapshot().documents[key];
  }

  /** @returns {Record<string, Record<string, any>>} */
  function all() {
    return snapshot().documents;
  }

  async function save() {
    // load() rejects on a corrupt/unreadable sidecar, so a failed load can
    // never be overwritten with an empty store.
    await load();
    const payload = JSON.stringify({ version: SIDECAR_VERSION, documents: snapshot().documents }, null, 2) + "\n";
    try {
      await io.write(io.path, payload);
      durable = cloneDocuments(snapshot().documents);
    } catch (error) {
      // Restore the last durably persisted state, not the mutated state, so a
      // failed write cannot leave in-memory readiness/ownership behind.
      data.documents = cloneDocuments(durable);
      throw error;
    }
  }

  /**
   * Serialize a read-modify-write of the sidecar. `mutate` receives the loaded
   * data and returns nothing; `save` runs after it inside the same queue slot.
   * @template T
   * @param {() => Promise<T> | T} mutate
   * @returns {Promise<T>}
   */
  function run(mutate) {
    const next = queue.then(async () => {
      await load();
      const value = await mutate();
      return value;
    });
    queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  return { load, get, set, remove, all, save, run, path: io.path };
}

/**
 * The adapter-facing document store: resolve a note path to its stable sidecar
 * key (record id when present, else path) and split/merge content.
 * @param {{ read: (path: string) => Promise<string>, write: (path: string, content: string) => Promise<void>, exists: (path: string) => Promise<boolean>, path: string }} io
 */
function createSidecar(io) {
  const store = createSidecarStore(io);

  /**
   * @param {string} path
   * @param {string | null} [raw]
   */
  function keyFor(path, raw) {
    const id = raw ? extractFrontmatterId(raw) : null;
    return id ? recordsKey(id) : pageKey(path);
  }

  return {
    store,
    keyFor,
    /** @param {string} id */
    keyForId(id) {
      return recordsKey(id);
    },
  };
}

/**
 * The shared note boundary used by both the Obsidian vault adapter and the test
 * double. `raw` performs the underlying file operations; this wrapper keeps
 * human notes comment-free while presenting the logical representation to the
 * runtime, and records the owned bookkeeping in the sidecar.
 *
 * @param {{
 *   sidecar: { read: (path: string) => Promise<string>, write: (path: string, content: string) => Promise<void>, exists: (path: string) => Promise<boolean>, path: string },
 *   isOwned: (path: string) => boolean,
 *   raw: {
 *     read: (path: string) => Promise<string>,
 *     write: (path: string, content: string) => Promise<void>,
 *     getFrontmatter: (path: string) => Promise<Record<string, unknown> | null>,
 *     updateFrontmatter: (path: string, updater: (fm: Record<string, unknown>) => void) => Promise<void>,
 *     rename?: (from: string, to: string) => Promise<void>
 *   }
 * }} config
 */
function createNoteBoundary(config) {
  const store = createSidecarStore(config.sidecar);
  const raw = config.raw;
  /** @type {Error | null} */
  let failure = null;

  async function safeLoad() {
    try {
      await store.load();
      failure = null;
      return true;
    } catch (error) {
      failure = /** @type {Error} */ (error);
      return false;
    }
  }

  /** @param {string} path @param {string | null | undefined} content */
  function keyFor(path, content) {
    const id = content == null ? null : extractFrontmatterId(content);
    return id ? recordsKey(id) : pageKey(path);
  }

  /** @param {string} path */
  async function read(path) {
    const content = await raw.read(path);
    if (!config.isOwned(path)) return content;
    if (containsImplementationComments(content)) return content;
    if (!(await safeLoad())) return content;
    const doc = store.get(keyFor(path, content));
    if (!doc) return content;
    return mergeContent(content, doc).content;
  }

  /** @param {string} path @param {string} logical */
  async function write(path, logical) {
    if (!config.isOwned(path)) {
      await raw.write(path, logical);
      return;
    }
    await store.run(async () => {
      const key = keyFor(path, logical);
      const existing = store.get(key) || {};
      const split = splitContent(logical);
      const nextRegions = Object.keys(split.regions).length
        ? split.regions
        : existing.regions || null;
      // Keep the last region set that still matches the committed note bytes as
      // a recoverable fallback. If the physical write below fails, a reload
      // reads the old tab instead of a detached (apparently missing) region.
      let previous = null;
      try {
        const physical = await raw.read(path);
        if (existing.regions && regionsMatchPhysical(physical, existing.regions)) {
          previous = existing.regions;
        } else if (existing.previous && regionsMatchPhysical(physical, existing.previous)) {
          previous = existing.previous;
        }
      } catch (error) {
        previous = existing.previous || null;
      }
      const doc = Object.assign({}, existing, {
        kind: existing.kind || extractFrontmatterType(logical) || null,
        recordId: existing.recordId || extractFrontmatterId(logical) || null,
        marker: existing.marker || split.marker,
        regions: nextRegions,
        meta: Object.assign({}, existing.meta, split.layout ? { layout: split.layout } : {}),
      });
      if (previous && !sameRegions(previous, nextRegions)) doc.previous = previous;
      else delete doc.previous;
      store.set(key, doc);
      // Durable ownership/readiness first: a crash before the physical write
      // leaves a recoverable sidecar record (with the previous regions) instead
      // of a comment-free note with no bookkeeping.
      await store.save();
      await raw.write(path, split.physical);
    });
  }

  /** @param {string} path */
  async function getFrontmatter(path) {
    const fm = await raw.getFrontmatter(path);
    if (!fm || !config.isOwned(path)) return fm;
    if (!(await safeLoad())) return fm;
    const doc = store.get(fm.id ? recordsKey(String(fm.id)) : pageKey(path));
    if (doc && doc.created) {
      return Object.assign({}, fm, {
        created_day: doc.created.day,
        created_timezone: doc.created.timezone,
      });
    }
    return fm;
  }

  /** @param {string} path @param {(fm: Record<string, unknown>) => void} updater */
  async function updateFrontmatter(path, updater) {
    if (!config.isOwned(path)) {
      await raw.updateFrontmatter(path, updater);
      return;
    }
    await store.run(async () => {
      const before = await raw.read(path);
      const key = keyFor(path, before);
      const doc = store.get(key) || {};
      // Capture legacy creation metadata from the physical file before the
      // frontmatter rewrite, and make the sidecar copy durable first.
      const taken = takeInternalFrontmatter(before);
      if (taken.created) {
        doc.created = taken.created;
        store.set(key, doc);
      }
      const created = doc.created || null;
      await raw.updateFrontmatter(path, (fm) => {
        const logical = Object.assign({}, fm);
        if (created) {
          logical.created_day = created.day;
          logical.created_timezone = created.timezone;
        }
        updater(logical);
        for (const existingKey of Object.keys(fm)) {
          if (!(existingKey in logical)) delete fm[existingKey];
        }
        for (const [field, value] of Object.entries(logical)) {
          if (field === "created_day" || field === "created_timezone") continue;
          fm[field] = value;
        }
        stripEmptyOptionalFields(fm, doc.kind || fm.type);
      });
      await store.save();
      if (taken.created) {
        // Only now remove the visible copy; a crash before this leaves the
        // value recoverable from the note itself.
        const cleaned = takeInternalFrontmatter(await raw.read(path));
        if (cleaned.created) await raw.write(path, cleaned.content);
      }
    });
  }

  /**
   * Update the record kind recorded for a path's document without touching
   * the note's authored content. Used when a filing action reclassifies a
   * record (note to resource) in place.
   * @param {string} path @param {string} kind
   */
  async function recordKind(path, kind) {
    await store.run(async () => {
      const content = await raw.read(path);
      const key = keyFor(path, content);
      const doc = store.get(key) || {};
      doc.kind = String(kind);
      if (!doc.recordId) doc.recordId = extractFrontmatterId(content) || null;
      store.set(key, doc);
      await store.save();
    });
  }

  /**
   * Merge a bookkeeping patch into a document and persist it. Readiness is
   * recorded only by callers that have observed completed template output.
   * @param {string} key @param {Record<string, any>} patch
   */
  async function record(key, patch) {
    await store.run(async () => {
      const doc = store.get(key) || {};
      const meta = Object.assign({}, doc.meta || {}, patch.meta || {});
      Object.assign(doc, patch);
      doc.meta = meta;
      store.set(key, doc);
      await store.save();
    });
  }

  /**
   * Record the readiness proof and seed canonical regions. Callers invoke this
   * only after template processing has completed.
   * @param {{ kind: string, recordId: string, day?: string, timezone?: string }} input
   */
  async function initializeDocument(input) {
    const key = recordsKey(input.recordId);
    await store.run(async () => {
      const existing = store.get(key) || {};
      const doc = Object.assign({}, existing, {
        kind: input.kind,
        recordId: String(input.recordId),
        marker: true,
      });
      if (input.day && input.timezone) doc.created = { day: input.day, timezone: input.timezone };
      if (!existing.regions) {
        const regions = defaultRegions({ kind: input.kind, recordId: String(input.recordId) });
        if (Object.keys(regions).length > 0) doc.regions = regions;
      }
      store.set(key, doc);
      await store.save();
    });
  }

  /**
   * Record immutable creation metadata from the operation plan. Not readiness.
   * @param {{ kind: string, recordId: string, day?: string, timezone?: string }} input
   */
  async function recordCreation(input) {
    const key = recordsKey(input.recordId);
    await store.run(async () => {
      const doc = store.get(key) || {};
      doc.kind = doc.kind || input.kind;
      doc.recordId = String(input.recordId);
      if (input.day && input.timezone) doc.created = { day: input.day, timezone: input.timezone };
      store.set(key, doc);
      await store.save();
    });
  }

  /** @param {string} from @param {string} to */
  async function rename(from, to) {
    if (raw.rename) await raw.rename(from, to);
    await store.run(async () => {
      const doc = store.get(pageKey(from));
      if (!doc) return;
      store.remove(pageKey(from));
      store.set(pageKey(to), doc);
      await store.save();
    });
  }

  return {
    store,
    keyFor,
    read,
    write,
    getFrontmatter,
    updateFrontmatter,
    record,
    recordKind,
    initializeDocument,
    recordCreation,
    rename,
    getFailure: () => failure,
  };
}

module.exports = {
  SIDECAR_VERSION,
  MARKER_PATTERN,
  PROJECTS_VIEW_PATTERN,
  COMMENT_LINE_PATTERNS,
  REGION_ORDER,
  REGION_DEFS,
  OPTIONAL_FIELDS,
  isEmptyOptional,
  stripEmptyOptionalFields,
  recordsKey,
  pageKey,
  extractFrontmatterId,
  extractFrontmatterType,
  takeInternalFrontmatter,
  stripComments,
  containsImplementationComments,
  splitContent,
  hasRegion,
  mergeContent,
  defaultRegions,
  defaultRecordTab,
  markerComment,
  appendLine,
  createSidecarStore,
  createSidecar,
  createNoteBoundary,
};
