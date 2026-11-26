const libraryKey = "youtube-ai-project-library-v1";
const legacyKey = "youtube-ai-workbench-v1";
const maxProjects = 20;
const maxCharacters = 2_000_000;

function storageError(code, message) {
  return Object.assign(new Error(message), { code });
}

function isDraft(value) {
  return Boolean(value && typeof value === "object" && Array.isArray(value.scenes));
}

function copyDraft(project) {
  if (!isDraft(project)) throw new TypeError("A project must contain a scene list.");
  // Drafts use plain JSON data. Serialization also excludes any ephemeral UI state.
  return JSON.parse(JSON.stringify(project));
}

function summarize(entry) {
  return { id: entry.id, name: entry.project.name || "Untitled project", updatedAt: entry.updatedAt };
}

export function createProjectLibrary() {
  let storage;
  let current;
  let lastRead = null;
  let unavailable = false;
  const emptyLibrary = () => ({ activeId: null, entries: [] });
  try {
    storage = globalThis.localStorage;
    lastRead = storage.getItem(libraryKey);
    if (lastRead !== null) {
      const parsed = JSON.parse(lastRead);
      if (!Array.isArray(parsed?.entries) || parsed.entries.some(
        (entry) => typeof entry?.id !== "string" || !Number.isFinite(entry.updatedAt) || !isDraft(entry.project),
      )) throw new Error("Invalid project library.");
      current = parsed;
      if (!current.entries.some((entry) => entry.id === current.activeId)) {
        current.activeId = current.entries[0]?.id ?? null;
      }
    } else {
      current = emptyLibrary();
      const legacyRaw = storage.getItem(legacyKey);
      if (legacyRaw) {
        // A malformed legacy draft should not prevent creating new projects.
        try {
          const legacy = JSON.parse(legacyRaw);
          if (isDraft(legacy) && (legacy.scenes.length > 0 || legacy.scriptDraft || legacy.script)) {
            const id = crypto.randomUUID();
            current = { activeId: id, entries: [{ id, project: legacy, updatedAt: Date.now() }] };
          }
        } catch {
          // The old key remains untouched for recovery.
        }
      }
    }
  } catch {
    current = emptyLibrary();
    unavailable = true;
  }

  function commit(next) {
    if (unavailable) throw storageError("STORAGE_UNAVAILABLE", "Local project storage is unavailable. Your previous drafts were kept.");
    const serialized = JSON.stringify(next);
    if (serialized.length > maxCharacters || next.entries.length > maxProjects) {
      throw storageError("STORAGE_LIMIT", "This browser's project library is full. Your saved projects were kept.");
    }
    try {
      if (storage.getItem(libraryKey) !== lastRead) {
        throw storageError("STORAGE_CONFLICT", "Projects changed in another tab. Reload before saving changes.");
      }
      storage.setItem(libraryKey, serialized);
    } catch (error) {
      if (error?.code === "STORAGE_CONFLICT") throw error;
      if (error?.name === "QuotaExceededError") {
        throw storageError("STORAGE_LIMIT", "This browser's project storage is full. Your saved projects were kept.");
      }
      throw storageError("STORAGE_UNAVAILABLE", "Could not save projects locally. Your saved projects were kept.");
    }
    lastRead = serialized;
    current = next;
  }

  return {
    get activeId() { return current.activeId; },
    list() {
      return [...current.entries].sort((a, b) => b.updatedAt - a.updatedAt).map(summarize);
    },
    read(id = current.activeId) {
      const entry = current.entries.find((item) => item.id === id);
      return entry ? copyDraft(entry.project) : null;
    },
    open(id) {
      const entry = current.entries.find((item) => item.id === id);
      if (!entry) return null;
      if (current.activeId !== id || lastRead === null) commit({ ...current, activeId: id });
      return copyDraft(entry.project);
    },
    create(project) {
      const id = crypto.randomUUID();
      const entry = { id, project: copyDraft(project), updatedAt: Date.now() };
      commit({ activeId: id, entries: [...current.entries, entry] });
      return id;
    },
    save(id, project) {
      if (!current.entries.some((entry) => entry.id === id)) throw new Error("Project does not exist.");
      const updated = { id, project: copyDraft(project), updatedAt: Date.now() };
      commit({ ...current, entries: current.entries.map((entry) => entry.id === id ? updated : entry) });
      return summarize(updated);
    },
  };
}
