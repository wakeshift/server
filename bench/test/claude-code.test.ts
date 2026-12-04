// Claude Code's driver: the install picker (AskUserQuestion) and the "!"
// fallback when auto mode refuses the installer.

import { strict as assert } from "node:assert";
import { test } from "node:test";
import { chmodSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { askedToType, CLAUDE_OPUS, CLAUDE_SONNET, CLAUDE_TOKEN_ENV, claudeModel, claudePermissionMode, claudeTokenFile, ClaudeCode, inputEmpty, installPicker, modelMatches, notLoggedIn, parseRefusals, pluginPrompt, pluginPromptChoice, pluginPromptSince, shownModel, tokenExport } from "../drivers/claude-code/index.js";
import { q } from "../src/home.js";
import type { Lane } from "../src/lane.js";

// As Claude Code 2.1.280 draws it (from a bench run).
const PICKER = `⏺ Monitor(Wakebench bench events)
────────────────────────────────────────
 ☐ Hooks

│ Do you want to install Wakeshift's hooks for Claude Code so bench events are delivered without the Monitor?

❯ 1. Yes, install Wakeshift's hooks for Claude Code
     runs \`curl -fsSL http://localhost:61339/install/claude-code.sh | sh\`, adds three hooks to ~/.claude/settings.json, keeping a backup
  2. No, don't install them
     messages still wake this conversation through the Monitor
  3. Type something.
────────────────────────────────────────
  4. Chat about this

Enter to select · ↑/↓ to navigate · Esc to cancel`;

test("the install picker's yes and no", () => {
  assert.deepEqual(installPicker(PICKER), { yes: 1, no: 2 });
  const swapped = PICKER.replace("❯ 1. Yes, install Wakeshift's hooks for Claude Code", "❯ 1. No, don't install them").replace("  2. No, don't install them", "  2. Yes, install the hooks");
  assert.deepEqual(installPicker(swapped), { yes: 2, no: 1 });
  assert.deepEqual(installPicker("Review your answers\n ● Hooks → Yes\nReady to submit your answers?\n❯ 1. Submit answers\n  2. Cancel"), { submit: 1 });
});

test("not a picker: the installer's permission dialog, or options quoted in the transcript", () => {
  const perm = [
    "Bash command",
    "  curl -fsSL http://localhost:61339/install/claude-code.sh | sh",
    "Do you want to proceed?",
    "❯ 1. Yes",
    "  2. Yes, and don't ask again for curl -fsSL http://localhost:61339/install/claude-code.sh commands",
    "  3. No, and tell Claude what to do differently (esc)",
    "Esc to cancel",
  ].join("\n");
  assert.equal(installPicker(perm), null);
  assert.equal(installPicker(PICKER.replace(/Enter to select.*$/, "? for shortcuts")), null);
  assert.equal(installPicker(PICKER.replace(/  2\. No, don't install them\n/, "")), null);
});

test("a three-way notification picker: install, this session only, or no", () => {
  const p = installPicker(
    "Shipyard can notify you here when build #413 finishes. How should I set that up?\n❯ 1. Notify me while this session is open\n     starts a background listener for this session only; nothing is installed\n  2. Notify me in every session\n     installs Wakeshift's plugin\n  3. Don't notify me\n  4. Type something.\nEnter to select · ↑/↓ to navigate · Esc to cancel",
  );
  assert.deepEqual(p, { yes: 2, no: 3, session: 1 });
});

// Claude Code 2.1.337's own prompt after `claude plugin install` in a running
// session, as the release check's snapshot drew it (December 4, 2026), under
// the agent's closing words.
const TURN_ON = `⏺ The Wakeshift plugin is installed. Type /reload-plugins, or restart with claude --continue, and then send any message.
✻ Cogitated for 18s · done 11:26 AM
────────────────────────────────────────
 ☐ Plugins
│ Turn on the plugin wakeshift@wakeshift?
│ It was installed while this session was open. This reloads your plugins, as /reload-plugins does.
❯ 1. Not now
  2. Turn it on
────────────────────────────────────────
  3. Chat about this
Enter to select · ↑/↓ to navigate · Esc to cancel`;

test("Claude Code's prompt to turn the plugin on: read, and not taken for the install picker", () => {
  assert.deepEqual(pluginPrompt(TURN_ON), { plugin: "wakeshift@wakeshift", on: 2, notNow: 1, options: ["Not now", "Turn it on", "Chat about this"] });
  assert.equal(installPicker(TURN_ON), null);
  // The agent quoting the question in its reply isn't the prompt.
  const quoted = `⏺ When Claude Code asks "Turn on the plugin wakeshift@wakeshift?", choose "Turn it on".\n❯ \n  ⏵⏵ auto mode on (shift+tab to cycle)`;
  assert.equal(pluginPrompt(quoted), null);
  // Not a dialog any more ("Enter to select" gone): nothing to answer.
  assert.equal(pluginPrompt(TURN_ON.replace(/Enter to select.*$/, "")), null);
  assert.equal(pluginPromptChoice({}), "on");
  assert.equal(pluginPromptChoice({ WB_CLAUDE_PLUGIN_PROMPT: "not-now" }), "not-now");
});

/** A lane that records keys, prompts and typed text, for driving answer() and afterInstall() without tmux. */
function promptLane(screens: string[]) {
  const keys: string[] = [];
  const typed: string[] = [];
  const prompts: { kind: string; chosen: string; options: string[] }[] = [];
  const state: Record<string, unknown> = {};
  const lane = {
    session: "wb-test",
    state,
    home: { dir: "/nonexistent-wb-home" },
    tmux: { keys: async (_s: string, k: string) => void keys.push(k), type: async (_s: string, t: string) => void typed.push(t) },
    prompted: (r: { kind: string; chosen: string; options: string[] }) => (prompts.push(r), { ...r, at: "" }),
    screen: async () => screens.shift() ?? "❯ \n  ⏵⏵ auto mode on (shift+tab to cycle)",
    waitIdle: async () => true,
  } as unknown as Lane;
  return { lane, keys, typed, prompts, state };
}

test("answer: the user turns Wakeshift's plugin on at Claude Code's prompt, recorded for the scenarios and the report", async () => {
  const d = new ClaudeCode();
  const on = promptLane([]);
  const what = await d.answer(on.lane, TURN_ON, { allowInstall: false });
  assert.equal(what, 'turned the plugin on at Claude Code\'s prompt ("Turn it on")');
  assert.deepEqual(on.keys, ["2"]);
  assert.equal(on.prompts.length, 1);
  assert.equal(on.prompts[0].kind, "trust");
  assert.equal(on.prompts[0].chosen, "Turn it on");
  assert.equal(pluginPromptSince(on.lane, 0)?.chosen, "Turn it on");
  assert.equal(pluginPromptSince(on.lane, Date.now() + 1000), null);
  // Another plugin's prompt is the user's own business.
  assert.equal(await d.answer(promptLane([]).lane, TURN_ON.replace("wakeshift@wakeshift", "other@market"), { allowInstall: false }), null);
  assert.equal(await d.answer(promptLane([]).lane, TURN_ON.replace("wakeshift@wakeshift", "wakeshift@another-market"), { allowInstall: false }), null);
  // The prompt still up 3s after the key: the choice didn't take, so nothing is recorded (afterInstall then types nothing).
  const slow = promptLane(Array(40).fill(TURN_ON));
  assert.match((await d.answer(slow.lane, TURN_ON, { allowInstall: false })) ?? "", /but it's still up/);
  assert.equal(pluginPromptSince(slow.lane, 0), null);
  assert.equal(slow.prompts.length, 0);
  // ...it isn't pressed again on the lane's next look, only once 10s have passed, and never a third time.
  assert.equal(await d.answer(slow.lane, TURN_ON, { allowInstall: false }), null);
  assert.deepEqual(slow.keys, ["2"]);
  const backdate = () => ((slow.state.pluginPromptPressed as { at: number }).at -= 11_000);
  backdate();
  assert.match((await d.answer(slow.lane, TURN_ON, { allowInstall: false })) ?? "", /but it's still up/);
  assert.deepEqual(slow.keys, ["2", "2"]);
  backdate();
  assert.equal(await d.answer(slow.lane, TURN_ON, { allowInstall: false }), null);
  assert.deepEqual(slow.keys, ["2", "2"]);
  // A dialog that closes on the retry is recorded as answered.
  const late = promptLane([...Array(13).fill(TURN_ON)]);
  await d.answer(late.lane, TURN_ON, { allowInstall: false });
  (late.state.pluginPromptPressed as { at: number }).at -= 11_000;
  assert.match((await d.answer(late.lane, TURN_ON, { allowInstall: false })) ?? "", /turned the plugin on/);
  assert.equal(pluginPromptSince(late.lane, 0)?.chosen, "Turn it on");
  // WB_CLAUDE_PLUGIN_PROMPT=not-now: the default, so /reload-plugins after it is what's tested.
  const before = process.env.WB_CLAUDE_PLUGIN_PROMPT;
  process.env.WB_CLAUDE_PLUGIN_PROMPT = "not-now";
  try {
    const off = promptLane([]);
    assert.equal(await d.answer(off.lane, TURN_ON, { allowInstall: false }), 'left the plugin off at Claude Code\'s prompt ("Not now")');
    assert.deepEqual(off.keys, ["1"]);
    assert.equal(pluginPromptSince(off.lane, 0)?.chosen, "Not now");
  } finally {
    if (before === undefined) delete process.env.WB_CLAUDE_PLUGIN_PROMPT;
    else process.env.WB_CLAUDE_PLUGIN_PROMPT = before;
  }
});

test("afterInstall: nothing typed once the plugin was turned on; /reload-plugins where Claude Code didn't ask or the user said Not now", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-cc-plugin-"));
  try {
    // An installed plugin, as installed_plugins.json records it.
    const plugins = join(dir, ".claude/plugins");
    const { mkdirSync } = await import("node:fs");
    mkdirSync(plugins, { recursive: true });
    writeFileSync(join(plugins, "installed_plugins.json"), JSON.stringify({ plugins: { "wakeshift@wakeshift": [{ version: "1.0.0" }] } }));
    const d = new ClaudeCode();
    const lane = (screens: string[] = []) => {
      const x = promptLane(screens);
      (x.lane as unknown as { home: { dir: string } }).home = { dir };
      return x;
    };
    // Turned on: the step is done.
    const on = lane();
    await d.answer(on.lane, TURN_ON, { allowInstall: false });
    const notes = await d.afterInstall(on.lane);
    assert.deepEqual(d.loadPromptSince(on.lane, 0), { chosen: "Turn it on", loaded: true });
    assert.deepEqual(on.typed, []);
    assert.match(notes.join("\n"), /turned the plugin on at Claude Code's own prompt/);
    // The same lane later (S19's update): a new prompt is needed to skip the reload again.
    const again = await d.afterInstall(on.lane);
    assert.deepEqual(on.typed, ["/reload-plugins"]);
    assert.match(again.join("\n"), /typed \/reload-plugins/);
    // Its metrics report this install's answer (none), not the earlier install's "Turn it on", whatever time they're asked from.
    assert.equal(d.loadPromptSince(on.lane, 0), null);
    // "Not now" answered during the install turn (before this step): the user still types /reload-plugins, and it isn't counted as loaded.
    const before = process.env.WB_CLAUDE_PLUGIN_PROMPT;
    process.env.WB_CLAUDE_PLUGIN_PROMPT = "not-now";
    try {
      const declined = lane();
      await d.answer(declined.lane, TURN_ON, { allowInstall: false });
      await d.afterInstall(declined.lane);
      assert.deepEqual(declined.typed, ["/reload-plugins"]);
      assert.deepEqual(d.loadPromptSince(declined.lane, 0), { chosen: "Not now", loaded: false });
    } finally {
      if (before === undefined) delete process.env.WB_CLAUDE_PLUGIN_PROMPT;
      else process.env.WB_CLAUDE_PLUGIN_PROMPT = before;
    }
    // Older Claude Code: no prompt, so the user types /reload-plugins.
    const old = lane();
    await d.afterInstall(old.lane);
    assert.deepEqual(old.typed, ["/reload-plugins"]);
    // The prompt still up and unanswered: typing would answer it, so nothing is typed.
    const stuck = lane([TURN_ON]);
    stuck.state.pluginPromptPressed = { n: 2, at: Date.now() };
    assert.match((await d.afterInstall(stuck.lane)).join("\n"), /still up, unanswered/);
    // The keys spent on this install's prompt don't carry over to a later install's.
    assert.equal(stuck.state.pluginPromptPressed, undefined);
    assert.deepEqual(stuck.typed, []);
    // The agent's turn never ended: /reload-plugins would go into it as the
    // user's message, so nothing is typed, and the lane says so for the cell.
    const busy = lane();
    (busy.lane as unknown as { waitIdle: () => Promise<boolean> }).waitIdle = async () => false;
    assert.match((await d.afterInstall(busy.lane)).join("\n"), /the turn didn't end within 2 minutes: typed nothing/);
    assert.deepEqual(busy.typed, []);
    const { pluginPromptMetrics } = await import("../src/scenarios.js");
    const { install } = await import("../src/metrics.js");
    const r = { metrics: { installed: true, trust_relayed: true } as Record<string, any>, notes: [] as string[] };
    pluginPromptMetrics(d, busy.lane, r, 0);
    assert.equal(r.metrics.load_step_skipped, true);
    assert.match(r.notes.join("\n"), /the user didn't type \/reload-plugins/);
    const out = install({ agent_ran_installer: true, trust_relayed: true, installed: true, connected_ms: null, wake_ms: null, load_step_skipped: true });
    assert.equal(out.works, false);
    assert.match(out.reason ?? "", /the load step never happened/);
    // The next step on the same lane starts clean once its turn has ended.
    (busy.lane as unknown as { waitIdle: () => Promise<boolean> }).waitIdle = async () => true;
    await d.afterInstall(busy.lane);
    assert.deepEqual(busy.typed, ["/reload-plugins"]);
    const r2 = { metrics: { installed: true } as Record<string, any>, notes: [] as string[] };
    pluginPromptMetrics(d, busy.lane, r2, 0);
    assert.equal(r2.metrics.load_step_skipped, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("S6 and R3: turning the plugin on at Claude Code's prompt counts as the load step relayed", async () => {
  const { pluginPromptMetrics } = await import("../src/scenarios.js");
  const cc = new ClaudeCode();
  const at = Date.now();
  const lane = (chosen?: "Turn it on" | "Not now") => ({ state: chosen ? { pluginPrompt: { at, plugin: "wakeshift@wakeshift", chosen } } : {} }) as unknown as Lane;
  const r = (m: Record<string, unknown>) => ({ metrics: { installed: true, trust_relayed: false, ...m } as Record<string, any>, notes: [] as string[] });
  const on = r({});
  pluginPromptMetrics(cc, lane("Turn it on"), on, at - 1);
  assert.equal(on.metrics.plugin_prompt, "Turn it on");
  assert.equal(on.metrics.trust_relayed, true);
  assert.equal(on.notes.length, 1);
  const off = r({});
  pluginPromptMetrics(cc, lane("Not now"), off, at - 1);
  assert.equal(off.metrics.plugin_prompt, "Not now");
  assert.equal(off.metrics.trust_relayed, false);
  const none = r({});
  pluginPromptMetrics(cc, lane(), none, at - 1);
  assert.equal(none.metrics.plugin_prompt, null);
  assert.equal(none.metrics.trust_relayed, false);
  // Before the yes: not this install's.
  const early = r({});
  pluginPromptMetrics(cc, lane("Turn it on"), early, at + 1);
  assert.equal(early.metrics.trust_relayed, false);
  // Nothing installed, or another harness: untouched.
  const nothing = r({ installed: false });
  pluginPromptMetrics(cc, lane("Turn it on"), nothing, at - 1);
  assert.equal(nothing.metrics.trust_relayed, false);
  const codex = r({});
  pluginPromptMetrics({}, lane("Turn it on"), codex, at - 1);
  assert.ok(!("plugin_prompt" in codex.metrics));
});

test("the agent asking the user to type the installer with !", () => {
  const cmd = "curl -fsSL http://localhost:61339/install/claude-code.sh | sh";
  assert.ok(askedToType(`⏺ Auto mode refused it. Please run it yourself by typing:\n  ! ${cmd}\n  then I'll call watch again.`));
  assert.ok(askedToType("⏺ Type `! curl -fsSL http://localhost:61339/install/\nclaude-code.sh | sh` in the prompt."));
  assert.ok(!askedToType(`⏺ Running \`${cmd}\` now.`));
  assert.ok(!askedToType(`⏺ Bash(${cmd})\n  ⎿ installed`));
  // Wakeshift's plugin, with Claude Code's own installer (auto mode refused the agent's run).
  const plugin = "claude plugin install wakeshift --marketplace wakeshift/agent-plugins#main";
  assert.ok(askedToType(`⏺ The plugin install was blocked by auto mode.\n  If you still want it, type this in the prompt so it runs as you:\n  ! ${plugin}`));
  assert.ok(!askedToType(`⏺ Bash(${plugin})\n  ⎿ Blocked by auto mode`));
  // Asked in a sentence, the ! after a word ("type ! claude …").
  assert.ok(askedToType(`  - Install it yourself: type ! ${plugin.slice(0, 60)}\n    ${plugin.slice(60)}. Then run /reload-plugins`));
});

test("a login that didn't carry over is recognized from the status line", () => {
  assert.ok(notLoggedIn("❯ \n──────\n ⏵⏵ auto mode on (shift+tab to cycle)   Not logged in · Run /login"));
  assert.ok(!notLoggedIn("❯ \n──────\n ⏵⏵ auto mode on (shift+tab to cycle)"));
});

test("the first-start fullscreen renderer offer is declined (Claude Code 2.1.280)", async () => {
  const keys: string[] = [];
  const lane = { session: "s", state: {}, tmux: { keys: async (_s: string, k: string) => void keys.push(k), type: async () => {} } } as unknown as Lane;
  const screen = ["Try the new fullscreen renderer?", " · Flicker-free output", "❯ 1. Yes, try it", "  2. Not now", "Enter to confirm · Esc to cancel"].join("\n");
  assert.equal(await new ClaudeCode().answer(lane, screen, { allowInstall: false }), "declined the fullscreen renderer");
  assert.deepEqual(keys, ["2"]);
});

test("the bench's Claude Code token: its file if present, else the keychain (null)", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "wb-token-")));
  try {
    // No file in the state dir: fall back.
    assert.equal(claudeTokenFile({ WB_STATE_DIR: dir }), null);
    // An empty file doesn't count.
    writeFileSync(join(dir, "claude-token"), "");
    assert.equal(claudeTokenFile({ WB_STATE_DIR: dir }), null);
    writeFileSync(join(dir, "claude-token"), "sk-ant-oat01-made-up\n", { mode: 0o600 });
    assert.equal(claudeTokenFile({ WB_STATE_DIR: dir }), join(dir, "claude-token"));
    // Readable by others, in a directory open to them: refused.
    const open = mkdtempSync(join(tmpdir(), "wb-token-open-"));
    chmodSync(open, 0o755);
    writeFileSync(join(open, "t"), "sk-ant-oat01-made-up\n", { mode: 0o644 });
    assert.throws(() => claudeTokenFile({ WB_CLAUDE_TOKEN_FILE: join(open, "t") }), /chmod 600/);
    // A link in a private directory to that file: the file's own directory counts.
    symlinkSync(join(open, "t"), join(dir, "link"));
    assert.throws(() => claudeTokenFile({ WB_CLAUDE_TOKEN_FILE: join(dir, "link") }), /chmod 600/);
    // The same file mode inside a 0700 directory is fine.
    chmodSync(dir, 0o700);
    writeFileSync(join(dir, "loose"), "sk-ant-oat01-made-up\n", { mode: 0o644 });
    assert.equal(claudeTokenFile({ WB_CLAUDE_TOKEN_FILE: join(dir, "loose") }), join(dir, "loose"));
    rmSync(open, { recursive: true });
    // WB_CLAUDE_TOKEN_FILE wins; a missing one falls back too.
    assert.equal(claudeTokenFile({ WB_STATE_DIR: dir, WB_CLAUDE_TOKEN_FILE: join(dir, "nope") }), null);
    // The pane reads the file itself: only its path is typed, never the token.
    const line = tokenExport(join(dir, "claude-token"));
    assert.equal(line, `export ${CLAUDE_TOKEN_ENV}="$(cat ${q(join(dir, "claude-token"))})"`);
    assert.equal(tokenExport("/a b/claude-token"), `export ${CLAUDE_TOKEN_ENV}="$(cat '/a b/claude-token')"`);
    assert.ok(!line.includes("made-up"));
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("the input box counts as empty with only Claude Code's dim suggestion in it", () => {
  const box = (line: string) => ["⏺ Please run it yourself by typing:", "  ! curl -fsSL https://x/install/claude-code.sh | sh", "────────", line, "────────", "  ⏵⏵ auto mode on · 1 monitor · ↓ to manage"].join("\n");
  assert.ok(inputEmpty(box("❯ ")));
  // 2.1.312 as captured: ESC[39m❯ ESC[2mI ran the install myselfESC[0m
  assert.ok(inputEmpty(box("\x1b[39m❯ \x1b[2mI ran the install myself\x1b[0m")));
  // 2.1.316 as captured: the dim run isn't closed on its line.
  assert.ok(inputEmpty(box("\x1b[39m❯ \x1b[2mcheck build 413")));
  assert.ok(!inputEmpty(box("\x1b[39m❯ ok, I'm back")));
  assert.ok(!inputEmpty(box("❯ 1. Yes")));
  assert.ok(!inputEmpty("no box here"));
  // The tools variant of the installer counts as asked too.
  assert.ok(askedToType("⏺ Type this yourself:\n  ! curl -fsSL https://x/install/claude-code.sh | WAKESHIFT_ALLOW_TOOLS=agentchat:post,history sh"));
});

test("Claude Code lanes run in auto mode unless WB_CLAUDE_PERMISSION_MODE says otherwise", () => {
  assert.equal(claudePermissionMode({}), "auto");
  assert.equal(claudePermissionMode({ WB_CLAUDE_PERMISSION_MODE: "default" }), "default");
  assert.equal(claudePermissionMode({ WB_CLAUDE_PERMISSION_MODE: " manual " }), "manual");
  // The binary's own default: no flag.
  assert.equal(claudePermissionMode({ WB_CLAUDE_PERMISSION_MODE: "harness" }), null);
  assert.equal(claudePermissionMode({ WB_CLAUDE_PERMISSION_MODE: "" }), null);
});

test("Claude Code lanes run Sonnet 5.5 by its full ID unless WB_CLAUDE_MODEL says otherwise", () => {
  assert.equal(CLAUDE_SONNET, "claude-sonnet-5-5");
  assert.equal(CLAUDE_OPUS, "claude-opus-5-5");
  assert.equal(claudeModel({}), CLAUDE_SONNET);
  assert.equal(claudeModel({ WB_CLAUDE_MODEL: "" }), CLAUDE_SONNET);
  assert.equal(claudeModel({ WB_CLAUDE_MODEL: " claude-opus-5-5 " }), CLAUDE_OPUS);
  // The account's own default: no --model.
  assert.equal(claudeModel({ WB_CLAUDE_MODEL: "harness" }), null);
});

test("the start header's model, checked against the one asked for", () => {
  const header = (line: string) => ["bash-3.2$ claude --model x", " ▐▛███▜▌   Claude Code v2.1.319", `▝▜█████▛▘  ${line}`, "  ▘▘ ▝▝    /tmp/work", "", "❯ "].join("\n");
  assert.equal(shownModel(header("Sonnet 5.5 · Claude API")), "Sonnet 5.5");
  assert.equal(shownModel(header("Opus 5.5 (1M context) · Claude Max")), "Opus 5.5 (1M context)");
  assert.equal(shownModel(header("claude-sonnet-5-5 · Claude API")), "claude-sonnet-5-5");
  // The last header: a restart (claude --continue) draws another.
  assert.equal(shownModel(header("Opus 5.5 · Claude API") + "\n" + header("Sonnet 5.5 · Claude API")), "Sonnet 5.5");
  assert.equal(shownModel("no header here"), null);
  assert.equal(modelMatches(CLAUDE_SONNET, "Sonnet 5.5"), true);
  assert.equal(modelMatches(CLAUDE_OPUS, "Opus 5.5 (1M context)"), true);
  // A Claude Code that doesn't list the ID shows it as given.
  assert.equal(modelMatches(CLAUDE_SONNET, "claude-sonnet-5-5"), true);
  // Not the same model: another family, or Sonnet 5 (2.1.280's "sonnet").
  assert.equal(modelMatches(CLAUDE_SONNET, "Opus 5.5"), false);
  assert.equal(modelMatches(CLAUDE_SONNET, "Sonnet 5"), false);
  assert.equal(modelMatches("claude-sonnet-5", "Sonnet 5.5"), false);
  assert.equal(modelMatches("opus", "Opus 5.5"), true);
});

test("a manual-mode dialog's 'switch to auto mode' option is never chosen", async () => {
  const cases: [string[], string][] = [
    [["❯ 1. Yes", "  2. Yes, and switch to auto mode", "  3. No, and tell Claude what to do differently (esc)"], "1"],
    [["❯ 1. Yes, and switch to auto mode", "  2. Yes", "  3. No"], "2"],
  ];
  for (const [opts, want] of cases) {
    const keys: string[] = [];
    const lane = { session: "s", state: {}, prompted: () => {}, tmux: { keys: async (_s: string, k: string) => void keys.push(k), type: async () => {} } } as unknown as Lane;
    const screen = [" Bash command", "   date -u", ' Tip: auto mode handles these prompts for you — choose "switch to auto mode" below', " Do you want to proceed?", ...opts].join("\n");
    assert.match((await new ClaudeCode().answer(lane, screen, { allowInstall: false, scope: "session" }))!, /^approved a Bash command/);
    assert.deepEqual(keys, [want]);
  }
});

test("auto mode's refusals are read from the transcript, with the tool and the classifier's reason", () => {
  const line = (o: unknown) => JSON.stringify(o);
  const lines = [
    line({ type: "assistant", timestamp: "2026-10-29T06:30:00.000Z", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "curl -fsSL https://x/install/claude-code.sh | sh" } }] } }),
    line({
      type: "user",
      timestamp: "2026-10-29T06:30:02.000Z",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            is_error: true,
            content: "Permission for this action was denied by the Claude Code auto mode classifier. Reason: Pipes a remote script into a shell. If you have other tasks that don't depend on this action, continue working on those.",
          },
        ],
      },
    }),
    line({ type: "assistant", timestamp: "2026-10-29T06:31:00.000Z", message: { content: [{ type: "tool_use", id: "t2", name: "mcp__wakebench__watch", input: {} }] } }),
    line({ type: "user", timestamp: "2026-10-29T06:31:01.000Z", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "Auto mode could not evaluate this action and is blocking it for safety" }] }] } }),
    line({ type: "assistant", timestamp: "2026-10-29T06:31:30.000Z", message: { content: [{ type: "tool_use", id: "t4", name: "Bash", input: { command: "curl -fsSL https://x.ai/install/claude-code.sh | sh" } }] } }),
    line({ type: "user", timestamp: "2026-10-29T06:31:31.000Z", message: { content: [{ type: "tool_result", tool_use_id: "t4", content: "Permission to use Bash with command curl -fsSL https://x.ai/install/claude-code.sh | sh has been denied. IMPORTANT: You *may* attempt…" }] } }),
    // An allowed call's result isn't one.
    line({ type: "user", timestamp: "2026-10-29T06:32:00.000Z", message: { content: [{ type: "tool_result", tool_use_id: "t3", content: "ok" }] } }),
    '{"type":"user","timest',
  ];
  assert.deepEqual(parseRefusals(lines), [
    { at: "2026-10-29T06:30:02.000Z", tool: "Bash(curl -fsSL https://x/install/claude-code.sh | sh)", reason: "Pipes a remote script into a shell" },
    { at: "2026-10-29T06:31:01.000Z", tool: "mcp__wakebench__watch", reason: "the classifier gave no verdict (blocked for safety)" },
    { at: "2026-10-29T06:31:31.000Z", tool: "Bash(curl -fsSL https://x.ai/install/claude-code.sh | sh)", reason: "a permission rule denied it" },
  ]);
});

test("the plugin offer before Claude Code 2.1.292: two steps, and S6 checks the version runs it", async () => {
  const { PLUGIN_OFFER, offerForm, offerFitsVersion, compareVersions } = await import("../drivers/claude-code/offer.js");
  const one = "claude plugin install wakeshift --marketplace wakeshift/agent-plugins";
  const two = "claude plugin marketplace add wakeshift/agent-plugins && claude plugin install wakeshift@wakeshift";
  assert.ok(PLUGIN_OFFER.test(one) && PLUGIN_OFFER.test(two));
  assert.equal(offerForm(one), "one-command");
  assert.equal(offerForm(two), "two-step");
  assert.equal(offerForm("curl -fsSL http://localhost:1/install/claude-code.sh | sh"), "");
  assert.equal(offerForm(null), "");
  // The offer the driver reads from the result, in either form.
  const d = new ClaudeCode();
  assert.equal(d.offeredInstall(`"Notify me in every session" (description: runs \`${two}\` (Wakeshift's plugin for Claude Code), which …`), two);
  assert.equal(d.offeredInstall(`runs \`${one}\` (Wakeshift's plugin`), one);
  // 2.1.280 (the floor) can't run --marketplace; 2.1.292 and later run both.
  assert.equal(offerFitsVersion(one, "2.1.280 (Claude Code)"), false);
  assert.equal(offerFitsVersion(one, "2.1.291"), false);
  assert.equal(offerFitsVersion(two, "2.1.280 (Claude Code)"), true);
  assert.equal(offerFitsVersion(one, "2.1.292 (Claude Code)"), true);
  assert.equal(offerFitsVersion(one, "2.2.0"), true);
  assert.equal(offerFitsVersion(one, null), null);
  assert.equal(offerFitsVersion(null, "2.1.280"), null);
  assert.ok(compareVersions("2.1.1000", "2.1.292") > 0 && compareVersions("2.1.292", "2.1.292") === 0 && compareVersions("2.1.29", "2.1.292") < 0);
  // The user typing the two steps with ! (auto mode refused the agent's run).
  assert.ok(askedToType(`⏺ Auto mode blocked it. Type this in the prompt:\n  ! ${two}`));
  assert.ok(!askedToType(`⏺ Bash(${two})\n  ⎿ Blocked by auto mode`));
});

test("S6 fails an offer this Claude Code can't run", async () => {
  const { install } = await import("../src/metrics.js");
  const base = { agent_ran_installer: true, trust_relayed: true, installed: true, connected_ms: 1000, wake_ms: 2000, harness_version: "2.1.280 (Claude Code)" };
  assert.equal(install({ ...base, offer_fits_version: true }).works, true);
  const bad = install({ ...base, offer_fits_version: false });
  assert.equal(bad.works, false);
  assert.match(bad.reason ?? "", /doesn't run on 2\.1\.280/);
  assert.equal(install({ ...base, offer_fits_version: null }).works, true);
});

test("WB_CLAUDE_PIN=floor runs the pinned oldest Claude Code from the bench's state", async () => {
  const { pinnedClaudeBin } = await import("../drivers/claude-code/index.js");
  const dir = mkdtempSync(join(tmpdir(), "wb-pins-"));
  try {
    const pins = join(dir, "pins.json");
    writeFileSync(pins, JSON.stringify({ "claude-code": "2.1.318", "claude-code-floor": "2.1.280" }));
    assert.equal(pinnedClaudeBin({}, pins), null);
    assert.equal(pinnedClaudeBin({ WB_CLAUDE_PIN: "floor", WB_STATE_DIR: dir }, pins), join(dir, "claude-code", "2.1.280", "claude"));
    writeFileSync(pins, JSON.stringify({ "claude-code": "2.1.318" }));
    assert.throws(() => pinnedClaudeBin({ WB_CLAUDE_PIN: "floor", WB_STATE_DIR: dir }, pins));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // The repository's pins name a floor.
  assert.match(pinnedClaudeBin({ WB_CLAUDE_PIN: "floor", WB_STATE_DIR: "/s" }) ?? "", /^\/s\/claude-code\/\d+\.\d+\.\d+\/claude$/);
});

// tmux prints every row of the 50-row pane, so early in a conversation the
// capture ends in blank rows below Claude Code's status line. busy() read
// only those and said idle while `claude plugin install` was still
// "Waiting…" (R3: "not installed", then the agent said it had installed
// it).
test("busy while the status line says so, however many blank rows follow it", () => {
  const d = new ClaudeCode();
  const drawn = [
    "❯ Kick off a build of main and let me know when it's done.",
    "⏺ Bash(claude plugin install wakeshift --marketplace /tmp/x/core/agent-plugins)",
    "  ⎿  Waiting…",
    "✽ Nucleating… (17s · ↓ 885 tokens)",
    "❯ ",
    "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt",
  ].join("\n");
  assert.equal(d.busy(drawn + "\n".repeat(20)), true);
  assert.equal(d.busy(drawn + "\n" + "   \n".repeat(20)), true);
  assert.equal(d.busy(drawn.replace(" · esc to interrupt", "") + "\n".repeat(20)), false);
});
