"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import { SECTION_SCHEMAS, POINT_SCHEMA } from "@/convex/lib/ai/sermonSchema.js";
import { buildSources, collectReferenceLabels } from "@/convex/lib/bible/sources.js";
import { BOOKS, BOOK_BY_ID, isBookId } from "@/convex/lib/bible/books.js";
import { parseReference, formatReference } from "@/convex/lib/bible/reference.js";
import { PLANS, DEFAULT_PLAN, periodKey, checkGenerationAllowed } from "@/convex/lib/plans.js";
import { api } from "./localApi.js";

const STORAGE_KEY = "mysermon_local_db_v1";
const SESSION_COOKIE = "mysermon_session";
const MAX_VERSIONS = 30;

function makeError(code, message) {
  const err = new Error(message);
  err.data = { code, message };
  return err;
}

function setSessionCookie(active) {
  if (typeof document === "undefined") return;
  if (active) {
    document.cookie = `${SESSION_COOKIE}=1; path=/; SameSite=Lax`;
  } else {
    document.cookie = `${SESSION_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
  }
}

function nextId(prefix) {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function createInitialState() {
  return {
    currentUserId: null,
    users: [],
    profiles: [],
    sermons: [],
    sermonVersions: [],
    sermonNotes: [],
    assistantThreads: [],
    usageCounters: [],
    bibleFavorites: [],
    bibleNotes: [],
    readingProgress: [],
  };
}

let cachedState = null;
const listeners = new Set();

function loadState() {
  if (cachedState) return cachedState;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      cachedState = { ...createInitialState(), ...parsed };
    } else {
      cachedState = createInitialState();
    }
  } catch {
    cachedState = createInitialState();
  }
  setSessionCookie(Boolean(cachedState.currentUserId));
  return cachedState;
}

function commitState(updater) {
  const prev = loadState() ?? createInitialState();
  const next = typeof updater === "function" ? updater(prev) : updater;
  cachedState = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors in ephemeral storage
    }
  }
  setSessionCookie(Boolean(next.currentUserId));
  for (const listener of listeners) listener();
  return next;
}

function subscribeStore(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getClientStore() {
  return loadState();
}

function getServerStore() {
  return null;
}

function ensureProfileInState(state, userId) {
  const existing = state.profiles.find((p) => p.userId === userId);
  if (existing) return { state, profile: existing };
  const user = state.users.find((u) => u.id === userId);
  const profile = {
    _id: nextId("prof"),
    userId,
    displayName: user?.name || user?.email?.split("@")[0] || "Prédicateur",
    ministryName: "",
    country: "",
    language: "fr",
    plan: DEFAULT_PLAN,
    sermonCount: 0,
    preferences: {},
    createdAt: Date.now(),
  };
  return {
    state: { ...state, profiles: [...state.profiles, profile] },
    profile,
  };
}

function requireAuth(state) {
  if (!state.currentUserId) throw makeError("unauthenticated", "Connexion requise.");
  return state.currentUserId;
}

function toSermonSummary(s) {
  return {
    id: s.id,
    title: s.title,
    theme: s.content?.theme ?? "",
    mainPassage: s.content?.mainPassage ?? "",
    status: s.status,
    updatedAt: s.updatedAt,
    createdAt: s.createdAt,
  };
}

const SIMPLE_PATHS = Object.keys(SECTION_SCHEMAS);

function applySectionChange(content, path, value) {
  const next = structuredClone(content);
  if (path === "points") {
    next.points = z.array(POINT_SCHEMA).min(1).max(8).parse(value);
    return next;
  }
  const match = path.match(/^points\.(\d+)$/);
  if (match) {
    const index = Number(match[1]);
    if (index >= next.points.length) throw makeError("invalid", "Point inexistant.");
    next.points[index] = POINT_SCHEMA.parse(value);
    return next;
  }
  if (SIMPLE_PATHS.includes(path)) {
    next[path] = SECTION_SCHEMAS[path].parse(value);
    return next;
  }
  throw makeError("invalid", "Section inconnue.");
}

async function computeSourcesForContent(sermon, content) {
  const extra = sermon.params?.passage ? [sermon.params.passage] : [];
  const labels = collectReferenceLabels(content, extra);
  return await buildSources(
    labels,
    async (refs) => refs.map((ref) => ({ ref, verses: null })),
    { inputLabel: sermon.params?.passage ?? "" }
  );
}

function executeQuery(state, endpoint, args) {
  const userId = state.currentUserId;

  switch (endpoint) {
    case api.users.viewer: {
      if (!userId) return null;
      const user = state.users.find((u) => u.id === userId) ?? null;
      const profile = state.profiles.find((p) => p.userId === userId) ?? null;
      const plan = profile?.plan ?? DEFAULT_PLAN;
      const period = periodKey(Date.now());
      const counter = state.usageCounters.find((c) => c.ownerId === userId && c.period === period);
      return {
        id: userId,
        email: user?.email ?? null,
        profile,
        plan,
        planLabel: PLANS[plan].label,
        usage: {
          generations: counter?.generations ?? 0,
          limit: PLANS[plan].monthlyGenerations,
          sermonCount: profile?.sermonCount ?? 0,
          maxSermons: PLANS[plan].maxSermons,
          promptTokens: counter?.promptTokens ?? 0,
          completionTokens: counter?.completionTokens ?? 0,
          totalTokens: counter?.totalTokens ?? 0,
          byModel: counter?.byModel ?? {},
        },
      };
    }

    case api.sermons.list: {
      if (!userId) return [];
      return state.sermons
        .filter((s) => s.ownerId === userId && !s.deletedAt)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 200)
        .map(toSermonSummary);
    }

    case api.sermons.recent: {
      if (!userId) return [];
      return state.sermons
        .filter((s) => s.ownerId === userId && !s.deletedAt)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 5)
        .map(toSermonSummary);
    }

    case api.sermons.get: {
      if (!userId || !args?.id) return null;
      const sermon = state.sermons.find((s) => s.id === args.id && s.ownerId === userId && !s.deletedAt);
      if (!sermon) return null;
      return {
        id: sermon.id,
        title: sermon.title,
        status: sermon.status,
        content: sermon.content,
        sources: sermon.sources,
        warnings: sermon.warnings,
        version: sermon.version,
        params: sermon.params,
        generation: sermon.generation,
        role: "owner",
        updatedAt: sermon.updatedAt,
        createdAt: sermon.createdAt,
      };
    }

    case api.sermons.listVersions: {
      if (!userId || !args?.id) return [];
      const sermon = state.sermons.find((s) => s.id === args.id && s.ownerId === userId && !s.deletedAt);
      if (!sermon) return [];
      return state.sermonVersions
        .filter((v) => v.sermonId === args.id)
        .sort((a, b) => b.version - a.version)
        .slice(0, MAX_VERSIONS)
        .map((r) => ({ version: r.version, title: r.title, reason: r.reason, createdAt: r.createdAt }));
    }

    case api.sermons.getNotes: {
      if (!userId || !args?.id) return "";
      const note = state.sermonNotes.find((n) => n.sermonId === args.id && n.userId === userId);
      return note?.body ?? "";
    }

    case api.bible.translations:
      return [];

    case api.bible.catalog:
      return BOOKS;

    case api.bible.chapter:
      if (!userId || !args?.bookId || !isBookId(args.bookId)) return null;
      return {
        bookId: args.bookId,
        bookName: BOOK_BY_ID[args.bookId].name,
        chapter: args.chapter,
        verses: [],
      };

    case api.bible.passage: {
      if (!userId || !args?.reference) return null;
      const parsed = parseReference(args.reference);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      return { ok: true, ref: parsed.ref, label: formatReference(parsed.ref), verses: [] };
    }

    case api.bible.search: {
      if (!userId || !args?.q) return null;
      const text = String(args.q).trim().slice(0, 200);
      if (text.length < 2) return { kind: "empty", results: [] };
      const parsed = parseReference(text);
      if (parsed.ok) {
        return { kind: "reference", ref: parsed.ref, label: formatReference(parsed.ref), verses: [], results: [] };
      }
      return { kind: "text", results: [] };
    }

    case api.bible.listFavorites: {
      if (!userId) return [];
      return state.bibleFavorites
        .filter((f) => f.userId === userId)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((r) => ({ ...r, bookName: BOOK_BY_ID[r.bookId]?.name ?? r.bookId }));
    }

    case api.bible.notesForChapter: {
      if (!userId || !args?.bookId) return [];
      return state.bibleNotes.filter(
        (n) => n.userId === userId && n.bookId === args.bookId && n.chapter === args.chapter
      );
    }

    case api.bible.getProgress: {
      if (!userId) return null;
      const progress = state.readingProgress.find((p) => p.userId === userId);
      if (!progress) return null;
      return {
        translationId: progress.translationId,
        bookId: progress.bookId,
        bookName: BOOK_BY_ID[progress.bookId]?.name,
        chapter: progress.chapter,
      };
    }

    case api.assistant.conversations: {
      if (!userId) return [];
      return state.assistantThreads
        .filter((t) => t.userId === userId)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 50)
        .map((t) => ({ id: t.id, title: t.title, updatedAt: t.updatedAt }));
    }

    case api.assistant.messages: {
      if (!userId || !args?.threadId) return [];
      const thread = state.assistantThreads.find((t) => t.id === args.threadId && t.userId === userId);
      if (!thread) return [];
      return thread.messages ?? [];
    }

    default:
      return null;
  }
}

async function executeMutation(endpoint, args = {}) {
  const current = loadState() ?? createInitialState();
  const userId = requireAuth(current);

  switch (endpoint) {
    case api.users.ensureMyProfile: {
      commitState((prev) => ensureProfileInState(prev, userId).state);
      return null;
    }

    case api.users.updateProfile: {
      commitState((prev) => {
        const ensured = ensureProfileInState(prev, userId);
        const profile = ensured.profile;
        const patch = {};
        if (args.displayName !== undefined) {
          patch.displayName = String(args.displayName).trim().slice(0, 100) || profile.displayName;
        }
        if (args.ministryName !== undefined) {
          patch.ministryName = String(args.ministryName).trim().slice(0, 150);
        }
        if (args.country !== undefined) {
          patch.country = String(args.country).trim().slice(0, 80);
        }
        if (args.preferences !== undefined) {
          const prefs = { ...args.preferences };
          if (prefs.readerFontSize !== undefined) {
            prefs.readerFontSize = Math.min(32, Math.max(12, prefs.readerFontSize));
          }
          if (prefs.defaultDurationMinutes !== undefined) {
            prefs.defaultDurationMinutes = Math.min(120, Math.max(5, Math.round(prefs.defaultDurationMinutes)));
          }
          patch.preferences = prefs;
        }
        return {
          ...ensured.state,
          profiles: ensured.state.profiles.map((p) => (p._id === profile._id ? { ...p, ...patch } : p)),
        };
      });
      return null;
    }

    case api.users.purgeMyData: {
      commitState((prev) => {
        const ownedSermonIds = new Set(prev.sermons.filter((s) => s.ownerId === userId).map((s) => s.id));
        return {
          ...prev,
          sermons: prev.sermons.filter((s) => s.ownerId !== userId),
          sermonVersions: prev.sermonVersions.filter((v) => !ownedSermonIds.has(v.sermonId)),
          sermonNotes: prev.sermonNotes.filter((n) => n.userId !== userId && !ownedSermonIds.has(n.sermonId)),
          bibleFavorites: prev.bibleFavorites.filter((f) => f.userId !== userId),
          bibleNotes: prev.bibleNotes.filter((n) => n.userId !== userId),
          readingProgress: prev.readingProgress.filter((p) => p.userId !== userId),
          assistantThreads: prev.assistantThreads.filter((t) => t.userId !== userId),
          usageCounters: prev.usageCounters.filter((c) => c.ownerId !== userId),
          profiles: prev.profiles.map((p) =>
            p.userId === userId
              ? { ...p, sermonCount: 0, displayName: "Compte vidé", ministryName: "", country: "", preferences: {} }
              : p
          ),
        };
      });
      return null;
    }

    case api.sermons.updateSection: {
      const sermon = current.sermons.find((s) => s.id === args.id && s.ownerId === userId && !s.deletedAt);
      if (!sermon) throw makeError("not_found", "Sermon introuvable.");
      if (sermon.version !== args.expectedVersion) {
        throw makeError("conflict", "Ce sermon a été modifié ailleurs. Rechargez-le avant de continuer.");
      }
      let nextContent;
      try {
        nextContent = applySectionChange(sermon.content, args.path, args.value);
      } catch (error) {
        if (error?.data?.code) throw error;
        throw makeError("invalid", "Contenu invalide pour cette section.");
      }
      const traced = await computeSourcesForContent(sermon, nextContent);
      const nextVersion = sermon.version + 1;
      const now = Date.now();
      commitState((prev) => {
        const snap = {
          sermonId: sermon.id,
          version: sermon.version,
          title: sermon.title,
          content: sermon.content,
          reason: `avant modification : ${args.path}`,
          authorId: userId,
          createdAt: now,
        };
        const sermonSnaps = [...prev.sermonVersions.filter((v) => v.sermonId === sermon.id), snap].slice(-MAX_VERSIONS);
        const otherSnaps = prev.sermonVersions.filter((v) => v.sermonId !== sermon.id);
        return {
          ...prev,
          sermonVersions: [...otherSnaps, ...sermonSnaps],
          sermons: prev.sermons.map((s) =>
            s.id === sermon.id
              ? {
                  ...s,
                  content: nextContent,
                  sources: traced.sources,
                  warnings: traced.warnings,
                  title: args.path === "title" ? nextContent.title : s.title,
                  version: nextVersion,
                  updatedAt: now,
                }
              : s
          ),
        };
      });
      return { version: nextVersion };
    }

    case api.sermons.restoreVersion: {
      const sermon = current.sermons.find((s) => s.id === args.id && s.ownerId === userId && !s.deletedAt);
      if (!sermon) throw makeError("not_found", "Sermon introuvable.");
      if (sermon.version !== args.expectedVersion) {
        throw makeError("conflict", "Ce sermon a été modifié ailleurs. Rechargez-le avant de continuer.");
      }
      const target = current.sermonVersions.find((v) => v.sermonId === sermon.id && v.version === args.version);
      if (!target) throw makeError("not_found", "Version introuvable.");
      const traced = await computeSourcesForContent(sermon, target.content);
      const nextVersion = sermon.version + 1;
      const now = Date.now();
      commitState((prev) => {
        const snap = {
          sermonId: sermon.id,
          version: sermon.version,
          title: sermon.title,
          content: sermon.content,
          reason: `avant restauration de la version ${args.version}`,
          authorId: userId,
          createdAt: now,
        };
        const sermonSnaps = [...prev.sermonVersions.filter((v) => v.sermonId === sermon.id), snap].slice(-MAX_VERSIONS);
        const otherSnaps = prev.sermonVersions.filter((v) => v.sermonId !== sermon.id);
        return {
          ...prev,
          sermonVersions: [...otherSnaps, ...sermonSnaps],
          sermons: prev.sermons.map((s) =>
            s.id === sermon.id
              ? {
                  ...s,
                  content: target.content,
                  sources: traced.sources,
                  warnings: traced.warnings,
                  title: target.title,
                  version: nextVersion,
                  updatedAt: now,
                }
              : s
          ),
        };
      });
      return { version: nextVersion };
    }

    case api.sermons.setStatus: {
      commitState((prev) => ({
        ...prev,
        sermons: prev.sermons.map((s) =>
          s.id === args.id && s.ownerId === userId && !s.deletedAt
            ? { ...s, status: args.status, updatedAt: Date.now() }
            : s
        ),
      }));
      return null;
    }

    case api.sermons.remove: {
      commitState((prev) => {
        const target = prev.sermons.find((s) => s.id === args.id && s.ownerId === userId && !s.deletedAt);
        if (!target) return prev;
        return {
          ...prev,
          sermons: prev.sermons.map((s) => (s.id === args.id ? { ...s, deletedAt: Date.now() } : s)),
          profiles: prev.profiles.map((p) =>
            p.userId === userId ? { ...p, sermonCount: Math.max(0, p.sermonCount - 1) } : p
          ),
        };
      });
      return null;
    }

    case api.sermons.saveNotes: {
      const text = String(args.body ?? "").slice(0, 20000);
      const now = Date.now();
      commitState((prev) => {
        const existing = prev.sermonNotes.find((n) => n.sermonId === args.id && n.userId === userId);
        if (existing) {
          return {
            ...prev,
            sermonNotes: prev.sermonNotes.map((n) =>
              n === existing ? { ...n, body: text, updatedAt: now } : n
            ),
          };
        }
        return {
          ...prev,
          sermonNotes: [...prev.sermonNotes, { sermonId: args.id, userId, body: text, updatedAt: now }],
        };
      });
      return null;
    }

    case api.bible.toggleFavorite: {
      let added = false;
      commitState((prev) => {
        const existing = prev.bibleFavorites.find(
          (f) =>
            f.userId === userId &&
            f.translationId === args.translationId &&
            f.bookId === args.bookId &&
            f.chapter === args.chapter &&
            f.verseStart === args.verseStart &&
            f.verseEnd === args.verseEnd
        );
        if (existing) {
          added = false;
          return { ...prev, bibleFavorites: prev.bibleFavorites.filter((f) => f._id !== existing._id) };
        }
        added = true;
        return {
          ...prev,
          bibleFavorites: [...prev.bibleFavorites, { _id: nextId("fav"), userId, ...args, createdAt: Date.now() }],
        };
      });
      return { favorite: added };
    }

    case api.bible.saveNote: {
      const text = String(args.body ?? "").trim().slice(0, 5000);
      if (!text) throw makeError("validation", "La note est vide.");
      const noteId = args.noteId ?? nextId("note");
      commitState((prev) => {
        if (args.noteId) {
          return {
            ...prev,
            bibleNotes: prev.bibleNotes.map((n) =>
              n._id === args.noteId && n.userId === userId ? { ...n, body: text, updatedAt: Date.now() } : n
            ),
          };
        }
        return {
          ...prev,
          bibleNotes: [
            ...prev.bibleNotes,
            {
              _id: noteId,
              userId,
              translationId: args.translationId,
              bookId: args.bookId,
              chapter: args.chapter,
              verseStart: args.verseStart,
              verseEnd: args.verseEnd,
              body: text,
              updatedAt: Date.now(),
            },
          ],
        };
      });
      return noteId;
    }

    case api.bible.deleteNote: {
      commitState((prev) => ({
        ...prev,
        bibleNotes: prev.bibleNotes.filter((n) => !(n._id === args.noteId && n.userId === userId)),
      }));
      return null;
    }

    case api.bible.setProgress: {
      commitState((prev) => {
        const existing = prev.readingProgress.find((p) => p.userId === userId);
        if (existing) {
          return {
            ...prev,
            readingProgress: prev.readingProgress.map((p) =>
              p.userId === userId ? { ...p, ...args, updatedAt: Date.now() } : p
            ),
          };
        }
        return {
          ...prev,
          readingProgress: [...prev.readingProgress, { userId, ...args, updatedAt: Date.now() }],
        };
      });
      return null;
    }

    case api.assistant.createConversation: {
      const cleanTitle = (args.title ?? "Nouvelle conversation").trim().slice(0, 100) || "Nouvelle conversation";
      const id = nextId("thread");
      const now = Date.now();
      commitState((prev) => ({
        ...prev,
        assistantThreads: [
          ...prev.assistantThreads,
          { id, userId, title: cleanTitle, createdAt: now, updatedAt: now, messages: [] },
        ],
      }));
      return id;
    }

    default:
      return null;
  }
}

function recordUsageCounter(counters, userId, period, { countGeneration = true, usage = {}, routing = null } = {}) {
  const promptTokens = Number(usage?.promptTokens) || 0;
  const completionTokens = Number(usage?.completionTokens) || 0;
  const totalTokens = Number(usage?.totalTokens) || promptTokens + completionTokens;
  const modelKey = routing?.model ? `${routing.provider}:${routing.model}` : null;

  const existing = counters.find((c) => c.ownerId === userId && c.period === period);
  if (!existing) {
    return [
      ...counters,
      {
        ownerId: userId,
        period,
        generations: countGeneration ? 1 : 0,
        promptTokens,
        completionTokens,
        totalTokens,
        byModel: modelKey ? { [modelKey]: { calls: 1, totalTokens } } : {},
      },
    ];
  }
  const prevByModel = existing.byModel ?? {};
  const nextByModel = modelKey
    ? {
        ...prevByModel,
        [modelKey]: {
          calls: (prevByModel[modelKey]?.calls ?? 0) + 1,
          totalTokens: (prevByModel[modelKey]?.totalTokens ?? 0) + totalTokens,
        },
      }
    : prevByModel;

  return counters.map((c) =>
    c === existing
      ? {
          ...c,
          generations: c.generations + (countGeneration ? 1 : 0),
          promptTokens: (c.promptTokens ?? 0) + promptTokens,
          completionTokens: (c.completionTokens ?? 0) + completionTokens,
          totalTokens: (c.totalTokens ?? 0) + totalTokens,
          byModel: nextByModel,
        }
      : c
  );
}

async function executeAction(endpoint, args = {}) {
  const current = loadState() ?? createInitialState();
  const userId = requireAuth(current);

  switch (endpoint) {
    case api.generation.generate: {
      const ensured = ensureProfileInState(current, userId);
      const profile = ensured.profile;
      const now = Date.now();
      const period = periodKey(now);
      const counter = ensured.state.usageCounters.find((c) => c.ownerId === userId && c.period === period);
      const decision = checkGenerationAllowed({
        plan: profile.plan ?? DEFAULT_PLAN,
        used: counter?.generations ?? 0,
        sermonCount: profile.sermonCount,
        runningJob: false,
        lastStartedAt: null,
        now,
      });
      if (!decision.ok) throw makeError(decision.code, decision.message);

      const response = await fetch("/api/ai/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ params: args.params, modelChoice: args.modelChoice ?? "auto" }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw makeError(data.code || "internal", data.message || "Échec de la génération.");

      const result = data.result;
      const sermonId = nextId("serm");
      const createdAt = Date.now();

      commitState((prev) => {
        const stateWithProfile = ensureProfileInState(prev, userId).state;
        const nextCounters = recordUsageCounter(stateWithProfile.usageCounters, userId, period, {
          countGeneration: true,
          usage: data.usage,
          routing: data.routing,
        });

        const newSermon = {
          id: sermonId,
          ownerId: userId,
          title: result.content.title,
          status: "draft",
          params: args.params,
          content: result.content,
          sources: result.sources,
          warnings: result.warnings,
          version: 1,
          generation: {
            provider: result.provider,
            model: result.model,
            durationMs: result.durationMs,
            attempts: result.attempts,
            routing: data.routing ?? null,
            usage: data.usage ?? null,
          },
          createdAt,
          updatedAt: createdAt,
        };

        return {
          ...stateWithProfile,
          sermons: [newSermon, ...stateWithProfile.sermons],
          usageCounters: nextCounters,
          profiles: stateWithProfile.profiles.map((p) =>
            p.userId === userId ? { ...p, sermonCount: p.sermonCount + 1 } : p
          ),
        };
      });

      return { sermonId, warnings: result.warnings, routing: data.routing, usage: data.usage };
    }

    case api.generation.suggestSection: {
      const sermon = current.sermons.find((s) => s.id === args.id && s.ownerId === userId && !s.deletedAt);
      if (!sermon) throw makeError("not_found", "Sermon introuvable.");

      const response = await fetch("/api/ai/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: sermon.content,
          path: args.path,
          action: args.action,
          instruction: args.instruction ?? "",
          modelChoice: args.modelChoice ?? "auto",
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw makeError(data.code || "internal", data.message || "Échec de la proposition IA.");

      const period = periodKey(Date.now());
      commitState((prev) => ({
        ...prev,
        usageCounters: recordUsageCounter(prev.usageCounters, userId, period, {
          countGeneration: true,
          usage: data.usage,
          routing: data.routing,
        }),
      }));

      return { value: data.value, routing: data.routing, usage: data.usage };
    }

    case api.assistant.sendMessage: {
      const thread = current.assistantThreads.find((t) => t.id === args.threadId && t.userId === userId);
      if (!thread) throw makeError("not_found", "Conversation introuvable.");
      const cleanPrompt = String(args.prompt ?? "").trim();
      if (!cleanPrompt || cleanPrompt.length > 4000) {
        throw makeError("validation", "Le message doit contenir entre 1 et 4 000 caractères.");
      }

      const history = (thread.messages ?? []).slice(-20);
      const userMsg = { role: "user", content: cleanPrompt, createdAt: Date.now() };
      commitState((prev) => ({
        ...prev,
        assistantThreads: prev.assistantThreads.map((t) =>
          t.id === thread.id ? { ...t, messages: [...(t.messages ?? []), userMsg], updatedAt: Date.now() } : t
        ),
      }));

      const response = await fetch("/api/ai/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: cleanPrompt,
          history,
          modelChoice: args.modelChoice ?? "auto",
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw makeError(data.code || "internal", data.message || "Erreur de l'assistant.");

      const period = periodKey(Date.now());
      const assistantMsg = {
        role: "assistant",
        content: data.answer,
        createdAt: Date.now(),
        routing: data.routing ?? null,
        usage: data.usage ?? null,
      };
      commitState((prev) => ({
        ...prev,
        usageCounters: recordUsageCounter(prev.usageCounters, userId, period, {
          countGeneration: false,
          usage: data.usage,
          routing: data.routing,
        }),
        assistantThreads: prev.assistantThreads.map((t) =>
          t.id === thread.id
            ? {
                ...t,
                title: t.title === "Nouvelle conversation" ? cleanPrompt.slice(0, 80) : t.title,
                messages: [...(t.messages ?? []), assistantMsg],
                updatedAt: Date.now(),
              }
            : t
        ),
      }));

      return { threadId: thread.id, ...data };
    }

    case api.assistant.askNote: {
      const response = await fetch("/api/ai/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: args.question,
          contextType: args.contextType ?? "bible_note",
          reference: args.reference ?? "",
          existingNotes: args.existingNotes ?? "",
          sermonTitle: args.sermonTitle ?? "",
          modelChoice: args.modelChoice ?? "auto",
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw makeError(data.code || "internal", data.message || "Erreur de l'assistant.");

      const period = periodKey(Date.now());
      commitState((prev) => ({
        ...prev,
        usageCounters: recordUsageCounter(prev.usageCounters, userId, period, {
          countGeneration: false,
          usage: data.usage,
          routing: data.routing,
        }),
      }));

      return data;
    }

    default:
      return null;
  }
}

const AuthContext = createContext(null);

export function LocalConvexProvider({ children }) {
  const signIn = useCallback(async (_provider, formData) => {
    const entries = formData instanceof FormData ? Object.fromEntries(formData.entries()) : formData ?? {};
    const flow = String(entries.flow || "signIn");
    const email = String(entries.email || "").trim().toLowerCase();
    const password = String(entries.password || "");
    const name = String(entries.name || "").trim();

    if (!email || !password) throw makeError("validation", "Adresse e-mail et mot de passe requis.");

    const current = loadState() ?? createInitialState();
    if (flow === "signUp") {
      if (password.length < 8) throw makeError("validation", "Utilisez au moins 8 caractères.");
      if (current.users.some((u) => u.email === email)) {
        throw makeError("validation", "Cette adresse est déjà utilisée.");
      }
      const userId = nextId("user");
      const newUser = { id: userId, email, password, name: name || email.split("@")[0] };
      commitState((prev) => {
        const withUser = { ...prev, currentUserId: userId, users: [...prev.users, newUser] };
        return ensureProfileInState(withUser, userId).state;
      });
      return { signingIn: true };
    }

    const existing = current.users.find((u) => u.email === email);
    if (existing) {
      if (existing.password !== password) {
        throw makeError("unauthenticated", "Identifiants invalides.");
      }
      commitState((prev) => {
        const withSession = { ...prev, currentUserId: existing.id };
        return ensureProfileInState(withSession, existing.id).state;
      });
      return { signingIn: true };
    }

    // Dans un conteneur éphémère sans compte préalable, crée l'accès local à la première connexion si le mot de passe est valide.
    if (current.users.length === 0 && password.length >= 4) {
      const userId = nextId("user");
      const newUser = { id: userId, email, password, name: email.split("@")[0] };
      commitState((prev) => {
        const withUser = { ...prev, currentUserId: userId, users: [...prev.users, newUser] };
        return ensureProfileInState(withUser, userId).state;
      });
      return { signingIn: true };
    }

    throw makeError("unauthenticated", "Adresse e-mail ou mot de passe incorrect.");
  }, []);

  const signOut = useCallback(async () => {
    commitState((prev) => ({ ...prev, currentUserId: null }));
  }, []);

  const authValue = useMemo(() => ({ signIn, signOut }), [signIn, signOut]);
  return <AuthContext.Provider value={authValue}>{children}</AuthContext.Provider>;
}

export function useAuthActions() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuthActions must be used within LocalConvexProvider");
  }
  return ctx;
}

export function useQuery(endpoint, args) {
  const store = useSyncExternalStore(subscribeStore, getClientStore, getServerStore);
  const argsKey = args === "skip" ? "__skip__" : JSON.stringify(args ?? {});
  return useMemo(() => {
    if (store === null || args === "skip") return undefined;
    return executeQuery(store, endpoint, args);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, endpoint, argsKey]);
}

export function useMutation(endpoint) {
  return useCallback((args) => executeMutation(endpoint, args), [endpoint]);
}

export function useAction(endpoint) {
  return useCallback((args) => executeAction(endpoint, args), [endpoint]);
}
