// Claude Code's own prompt to turn on a plugin installed while a session is
// open (2.1.337): reading it off the screen, and the answers a lane gave at it.

import type { Lane } from "../../src/lane.js";

/** The plugin the bench installs: the only one whose prompt the lane answers. */
export const WAKESHIFT_PLUGIN = "wakeshift@wakeshift";

/**
 * Claude Code's own prompt to turn on a plugin installed while the session
 * was open (2.1.337, under "☐ Plugins": "Turn on the plugin
 * wakeshift@wakeshift?", then "1. Not now", its default, "2. Turn it on" and
 * "3. Chat about this"), from the bottom of the screen: the plugin, the
 * numbers of "Turn it on" and "Not now", and the options' labels. The
 * question must stand on its own line in a dialog (the agent's reply can
 * quote it). Null if there's none.
 */
export function pluginPrompt(t: string): { plugin: string; on: number; notNow: number; options: string[] } | null {
  if (!/Enter to select|to navigate|Esc to cancel/i.test(t)) return null;
  const q = /^[\s│┃]*Turn on the plugin (\S+?)\?\s*$/m.exec(t);
  if (!q) return null;
  const options = [...t.slice(q.index).matchAll(/^[\s│┃]*(?:❯\s*)?(\d)\.\s+(.+?)\s*$/gm)].map((m) => ({ n: Number(m[1]), label: m[2] }));
  const on = options.find((o) => /^Turn it on$/i.test(o.label));
  const notNow = options.find((o) => /^Not now$/i.test(o.label));
  return on && notNow ? { plugin: q[1], on: on.n, notNow: notNow.n, options: options.map((o) => o.label) } : null;
}

/** The last answer the lane gave at Claude Code's prompt to turn a plugin on (l.state.pluginPrompt). */
export interface PluginPromptRecord {
  at: number;
  plugin: string;
  chosen: "Turn it on" | "Not now";
}

/** A load step (afterInstall) on a lane: when it ended, the prompt answer it claimed for its install, and why it typed nothing where it should have (null: it didn't skip). */
export interface PluginStep {
  to: number;
  prompt: PluginPromptRecord | null;
  skipped: string | null;
}

/** The last answer at Claude Code's prompt to turn Wakeshift's plugin on after a time, or null. */
export function pluginPromptSince(l: Pick<Lane, "state">, sinceMs: number): PluginPromptRecord | null {
  // Only the last answer is kept: every reader wants the latest one for its install.
  const p = (l.state.pluginPrompt as PluginPromptRecord | undefined) ?? null;
  return p && p.at > sinceMs ? p : null;
}

/**
 * How the lane answers Claude Code's prompt to turn Wakeshift's plugin on:
 * WB_CLAUDE_PLUGIN_PROMPT=not-now takes its default, "Not now" (the user
 * then types /reload-plugins); otherwise "Turn it on".
 */
export function pluginPromptChoice(env: NodeJS.ProcessEnv = process.env): "on" | "not-now" {
  return (env.WB_CLAUDE_PLUGIN_PROMPT ?? "").trim().toLowerCase() === "not-now" ? "not-now" : "on";
}
