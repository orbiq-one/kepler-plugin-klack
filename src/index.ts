import {
  definePlugin,
  Command,
  Action,
  Icon,
  Accessory,
} from "@kepler-app/plugin-sdk";
import type {
  PluginAction,
  PluginContext,
  PluginIcon,
  PluginListItem,
  PluginQuery,
  PluginResultItem,
  PluginResultRow,
} from "@kepler-app/plugin-sdk";

// ── constants ────────────────────────────────────────────────────────────────

const KLACK_BUNDLE_ID = "com.henrikruscon.Klack";
const KLACK_WEBSITE = "https://tryklack.com/";
const STORAGE_APP_PATH_KEY = "klackAppPath";
const DEFAULT_APP_PATHS = ["/Applications/Klack.app", "~/Applications/Klack.app"];
const CLI_TIMEOUT_MS = 5000;
const DEFAULTS_TIMEOUT_MS = 3000;
const APPLE_EPOCH_OFFSET = 978307200; // Seconds between Unix epoch (1970) and Apple epoch (2001)

const NONE_SWITCH = "None" as const;

const BRANDS = [
  { name: "Klack", switches: [{ name: "Aqua Pop", icon: "switches/AquaPop.png" }] },
  { name: "Keychron", switches: [{ name: "Super Red", icon: "switches/SuperRed.png" }] },
  { name: "CherryMX", switches: [{ name: "Japanese Black", icon: "switches/JapaneseBlack.png" }] },
  {
    name: "Everglide",
    switches: [
      { name: "Crystal Purple", icon: "switches/CrystalPurple.png" },
      { name: "Oreo", icon: "switches/Oreo.png" },
    ],
  },
  { name: "Flurples", switches: [{ name: "Cardboard", icon: "switches/Cardboard.png" }] },
  { name: "Gateron", switches: [{ name: "Milky Yellow", icon: "switches/MilkyYellow.png" }] },
  { name: "NovelKeys", switches: [{ name: "Cream", icon: "switches/Cream.png" }] },
] as const;

type SwitchEntry = { name: string; brand?: string; icon?: string };

const ALL_SWITCHES: SwitchEntry[] = [
  { name: NONE_SWITCH },
  ...BRANDS.flatMap((b) =>
    b.switches.map((s) => ({ name: s.name as string, brand: b.name as string, icon: s.icon as string })),
  ),
];

const VOLUME_STEPS = Array.from({ length: 21 }, (_, i) => i * 5);

const NF = new Intl.NumberFormat("en-US");

// ── errors ───────────────────────────────────────────────────────────────────

type KlackErrorKind = "not-installed" | "needs-update" | "unknown";

class KlackError extends Error {
  constructor(
    public readonly kind: KlackErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "KlackError";
  }
}

const ERROR_TITLES: Record<KlackErrorKind, string> = {
  "not-installed": "Klack is not installed",
  "needs-update": "Klack needs an update",
  unknown: "Couldn't reach Klack",
};

// ── shell / path helpers ─────────────────────────────────────────────────────

function shellQuote(arg: string): string {
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

function quoteExecutable(path: string): string {
  if (path.startsWith("~/")) {
    return `"$HOME"/${shellQuote(path.slice(2))}`;
  }
  return shellQuote(path);
}

function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function klackBinary(appPath: string): string {
  return `${appPath.replace(/\/+$/, "")}/Contents/MacOS/Klack`;
}

function klackAction(appPath: string, args: string[]): PluginAction {
  const cmd = [quoteExecutable(klackBinary(appPath)), ...args.map(shellQuote)].join(" ");
  return Action.appleScript(`do shell script ${appleScriptString(cmd)}`);
}

// ── klack cli ────────────────────────────────────────────────────────────────

async function hasCli(ctx: PluginContext, appPath: string): Promise<boolean> {
  const res = await ctx.process.exec({
    executable: "/usr/bin/defaults",
    arguments: ["read", `${appPath}/Contents/Info`, "CFBundleShortVersionString"],
    timeoutMs: DEFAULTS_TIMEOUT_MS,
  });
  if (res.exitCode !== 0) return false;
  const [major, minor = 0] = res.stdout.trim().split(".").map(Number);
  return major > 2 || (major === 2 && minor >= 3);
}

async function appExists(ctx: PluginContext, appPath: string): Promise<boolean> {
  const res = await ctx.process.exec({
    executable: "/bin/test",
    arguments: ["-x", klackBinary(appPath)],
    timeoutMs: DEFAULTS_TIMEOUT_MS,
  });
  return res.exitCode === 0;
}

async function findKlackApp(ctx: PluginContext): Promise<string> {
  const cached = ctx.storage.get<string>(STORAGE_APP_PATH_KEY);
  if (cached && (await appExists(ctx, cached)) && (await hasCli(ctx, cached))) {
    return cached;
  }

  const candidates = new Set<string>(DEFAULT_APP_PATHS);
  try {
    const res = await ctx.process.exec({
      executable: "/usr/bin/mdfind",
      arguments: [`kMDItemCFBundleIdentifier == '${KLACK_BUNDLE_ID}'`],
      timeoutMs: DEFAULTS_TIMEOUT_MS,
    });
    if (res.exitCode === 0) {
      for (const line of res.stdout.split("\n")) {
        const trimmed = line.trim();
        if (trimmed) candidates.add(trimmed);
      }
    }
  } catch {
    // Fall back to default paths if Spotlight lookup fails.
  }

  let foundAny = false;
  for (const candidate of candidates) {
    if (!(await appExists(ctx, candidate))) continue;
    foundAny = true;
    if (await hasCli(ctx, candidate)) {
      ctx.storage.set(STORAGE_APP_PATH_KEY, candidate);
      return candidate;
    }
  }

  if (foundAny) {
    throw new KlackError(
      "needs-update",
      "Install Klack 2.3 or later from tryklack.com or the Mac App Store.",
    );
  }

  throw new KlackError(
    "not-installed",
    "Install Klack from tryklack.com or the Mac App Store to use this plugin.",
  );
}

async function runKlack(ctx: PluginContext, appPath: string, args: string[]): Promise<string> {
  const res = await ctx.process.exec({
    executable: klackBinary(appPath),
    arguments: args,
    timeoutMs: CLI_TIMEOUT_MS,
  });
  if (res.exitCode !== 0) {
    const reason = res.stderr
      .trim()
      .split("\n")[0]
      ?.replace(/^Error:\s*/, "");
    throw new KlackError("unknown", reason || `Klack exited with code ${res.exitCode}.`);
  }
  return res.stdout;
}

type KlackState = {
  enabled: boolean;
  sleeping: boolean;
  switch: string;
  volume: number;
};

async function getState(ctx: PluginContext, appPath: string): Promise<KlackState> {
  const raw = await runKlack(ctx, appPath, ["status", "--json"]);
  const parsed = JSON.parse(raw) as Partial<KlackState>;
  return {
    enabled: Boolean(parsed.enabled),
    sleeping: Boolean(parsed.sleeping),
    switch: typeof parsed.switch === "string" ? parsed.switch : "",
    volume: typeof parsed.volume === "number" ? parsed.volume : 0,
  };
}

// ── helpers ──────────────────────────────────────────────────────────────────

function volumeLabel(v: number): string {
  if (v === 0) return "Muted";
  if (v === 30) return "Soft";
  if (v === 60) return "Balanced";
  if (v === 90) return "Loud";
  if (v === 100) return "Maximum";
  return "";
}

function speakerIcon(v: number): string {
  if (v === 0) return "speaker.slash";
  if (v < 40) return "speaker.wave.1";
  if (v < 70) return "speaker.wave.2";
  return "speaker.wave.3";
}

function filter(items: PluginListItem[], q: string): PluginListItem[] {
  if (!q) return items;
  const lq = q.toLowerCase();
  return items.filter(
    (i) => i.title.toLowerCase().includes(lq) || i.subtitle?.toLowerCase().includes(lq),
  );
}

function parseVolume(raw: string): number | null {
  const s = raw.trim().replace(/%$/, "");
  const n = Number(s);
  if (s && Number.isFinite(n) && n >= 0 && n <= 100) return Math.round(n);
  return null;
}

function fmtCount(n: number): string {
  return n === 0 ? "—" : NF.format(n);
}

function switchIconForName(name: string): PluginIcon {
  const s = ALL_SWITCHES.find((sw) => sw.name === name);
  return s?.icon ? Icon.asset(s.icon) : Icon.sfSymbol("keyboard");
}

function toErrorItem(err: unknown): PluginListItem {
  const klackErr =
    err instanceof KlackError
      ? err
      : new KlackError("unknown", err instanceof Error ? err.message : String(err));

  return {
    id: `klack-error-${klackErr.kind}`,
    title: ERROR_TITLES[klackErr.kind],
    subtitle: klackErr.message,
    icon: Icon.sfSymbol("exclamationmark.triangle"),
    action:
      klackErr.kind === "not-installed" || klackErr.kind === "needs-update"
        ? Action.url(KLACK_WEBSITE)
        : undefined,
  };
}

// ── item builders ────────────────────────────────────────────────────────────

function buildMainItems(appPath: string, state: KlackState | null): PluginListItem[] {
  const items: PluginListItem[] = [];

  if (state?.enabled === true) {
    items.push({
      id: "turn-off",
      title: "Turn Klack Off",
      subtitle: "Disable Klack",
      icon: Icon.sfSymbol("speaker.slash"),
      action: klackAction(appPath, ["off"]),
    });
  } else if (state?.enabled === false) {
    items.push({
      id: "turn-on",
      title: "Turn Klack On",
      subtitle: "Enable Klack",
      icon: Icon.sfSymbol("speaker.wave.3"),
      action: klackAction(appPath, ["on"]),
    });
  } else {
    items.push({
      id: "toggle",
      title: "Toggle Klack",
      subtitle: "Toggle Klack on or off",
      icon: Icon.sfSymbol("power"),
      action: klackAction(appPath, ["toggle"]),
    });
  }

  if (state?.sleeping === true) {
    items.push({
      id: "wake-up",
      title: "Wake Klack",
      subtitle: "Wake Klack from sleep",
      icon: Icon.sfSymbol("moon.zzz"),
      action: klackAction(appPath, ["wake"]),
    });
  } else if (state?.sleeping === false) {
    items.push({
      id: "sleep",
      title: "Sleep Klack",
      subtitle: "Put Klack to sleep",
      icon: Icon.sfSymbol("moon.zzz"),
      action: klackAction(appPath, ["sleep"]),
    });
  } else {
    items.push(
      {
        id: "sleep",
        title: "Sleep Klack",
        subtitle: "Put Klack to sleep",
        icon: Icon.sfSymbol("moon.zzz"),
        action: klackAction(appPath, ["sleep"]),
      },
      {
        id: "wake-up",
        title: "Wake Klack",
        subtitle: "Wake Klack from sleep",
        icon: Icon.sfSymbol("moon.zzz"),
        action: klackAction(appPath, ["wake"]),
      },
    );
  }

  items.push(
    {
      id: "vol-soft",
      title: "Set Volume to Soft",
      subtitle: "30%",
      icon: Icon.sfSymbol("speaker.wave.1"),
      accessory: state?.volume === 30 ? Accessory.badge("Current", true) : undefined,
      action: klackAction(appPath, ["volume", "30"]),
    },
    {
      id: "vol-balanced",
      title: "Set Volume to Balanced",
      subtitle: "60%",
      icon: Icon.sfSymbol("speaker.wave.2"),
      accessory: state?.volume === 60 ? Accessory.badge("Current", true) : undefined,
      action: klackAction(appPath, ["volume", "60"]),
    },
    {
      id: "vol-loud",
      title: "Set Volume to Loud",
      subtitle: "90%",
      icon: Icon.sfSymbol("speaker.wave.3"),
      accessory: state?.volume === 90 ? Accessory.badge("Current", true) : undefined,
      action: klackAction(appPath, ["volume", "90"]),
    },
  );

  return items;
}

function buildSwitchItems(appPath: string, currentSwitch?: string): PluginListItem[] {
  const current = currentSwitch?.toLowerCase();
  return ALL_SWITCHES.map((s) => {
    const isCurrent = Boolean(current) && current === s.name.toLowerCase();
    return {
      id: `switch-${s.name.toLowerCase().replace(/ /g, "-")}`,
      title: s.name === NONE_SWITCH ? "No Switch" : s.name,
      subtitle: s.brand ? `${s.brand}™` : "Disable switch sounds",
      icon: s.icon ? Icon.asset(s.icon) : Icon.sfSymbol("xmark.circle"),
      accessory: isCurrent ? Accessory.badge("Current", true) : undefined,
      action: klackAction(appPath, ["switch", s.name]),
    };
  });
}

function buildVolumeItems(appPath: string, currentVolume?: number): PluginListItem[] {
  return VOLUME_STEPS.map((v) => {
    const label = volumeLabel(v);
    return {
      id: `volume-${v}`,
      title: `${v}%`,
      subtitle: label || undefined,
      icon: Icon.sfSymbol(speakerIcon(v)),
      accessory: currentVolume === v ? Accessory.badge("Current", true) : undefined,
      action: klackAction(appPath, ["volume", String(v)]),
    };
  });
}

// ── stats ────────────────────────────────────────────────────────────────────

type RawStats = {
  statsEnabled?: boolean;
  hasStatsPermission?: boolean;
  keystrokes?: number;
  dings?: number;
  clicks?: number;
  favouriteSwitches?: Array<{ name?: string; keystrokes?: number; count?: number }>;
};

type LoadedStats = {
  appPath: string;
  data: RawStats;
  trackingSince?: Date;
};

// Read defensively — Klack could rename this key in a future version.
async function readFirstTrackedAt(ctx: PluginContext): Promise<Date | undefined> {
  try {
    const res = await ctx.process.exec({
      executable: "/usr/bin/defaults",
      arguments: ["read", KLACK_BUNDLE_ID, "localStatsSnapshot"],
      timeoutMs: DEFAULTS_TIMEOUT_MS,
    });
    if (res.exitCode !== 0) return undefined;
    const obj = JSON.parse(res.stdout) as { firstTrackedAt?: unknown };
    const appleSeconds = Number(obj.firstTrackedAt);
    if (!Number.isFinite(appleSeconds)) return undefined;
    return new Date((appleSeconds + APPLE_EPOCH_OFFSET) * 1000);
  } catch {
    return undefined;
  }
}

async function loadStats(ctx: PluginContext): Promise<LoadedStats> {
  const appPath = await findKlackApp(ctx);
  const [raw, trackingSince] = await Promise.all([
    runKlack(ctx, appPath, ["stats", "--json"]),
    readFirstTrackedAt(ctx),
  ]);
  return {
    appPath,
    data: JSON.parse(raw) as RawStats,
    trackingSince,
  };
}

function buildStatsItems(loaded: LoadedStats): PluginListItem[] {
  const { appPath, data } = loaded;

  if (data.statsEnabled === false) {
    return [
      {
        id: "stats-disabled",
        title: "Stats tracking is off",
        subtitle: "Turn on Stats in Klack → Settings → Stats to start collecting data.",
        icon: Icon.sfSymbol("chart.bar.xmark"),
        action: Action.open(appPath),
      },
    ];
  }

  if (data.hasStatsPermission === false) {
    return [
      {
        id: "stats-no-permission",
        title: "Permission required",
        subtitle: "Grant Accessibility permission in System Settings → Privacy & Security → Accessibility.",
        icon: Icon.sfSymbol("lock.shield"),
        action: Action.url("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"),
      },
    ];
  }

  const ks = Number(data.keystrokes ?? 0);
  const di = Number(data.dings ?? 0);
  const cl = Number(data.clicks ?? 0);
  const switches = (data.favouriteSwitches ?? [])
    .map((s) => ({ name: s.name ?? "?", count: Number(s.keystrokes ?? s.count ?? 0) }))
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count);

  const items: PluginListItem[] = [
    {
      id: "stat-keystrokes",
      title: "Keystrokes",
      icon: Icon.sfSymbol("keyboard"),
      accessory: Accessory.text(fmtCount(ks), true),
      action: Action.copy(String(ks)),
    },
    {
      id: "stat-dings",
      title: "Dings",
      icon: Icon.sfSymbol("bell"),
      accessory: Accessory.text(fmtCount(di), true),
      action: Action.copy(String(di)),
    },
    {
      id: "stat-clicks",
      title: "Clicks",
      icon: Icon.sfSymbol("computermouse"),
      accessory: Accessory.text(fmtCount(cl), true),
      action: Action.copy(String(cl)),
    },
  ];

  for (const s of switches) {
    items.push({
      id: `fav-${s.name.toLowerCase().replace(/ /g, "-")}`,
      title: s.name,
      icon: switchIconForName(s.name),
      accessory: Accessory.text(fmtCount(s.count), true),
      action: Action.copy(String(s.count)),
    });
  }

  return items;
}

function buildStatsSectionedResults(loaded: LoadedStats): PluginResultItem[] {
  const { data, trackingSince } = loaded;

  if (data.statsEnabled === false || data.hasStatsPermission === false) {
    return [
      {
        id: "stats-status",
        title: "Stats",
        rows: buildStatsItems(loaded).map((item) => ({ type: "list", item })),
      },
    ];
  }

  const ks = Number(data.keystrokes ?? 0);
  const di = Number(data.dings ?? 0);
  const cl = Number(data.clicks ?? 0);

  const usageRows: PluginResultRow[] = [
    {
      type: "list",
      item: {
        id: "stat-keystrokes",
        title: "Keystrokes",
        icon: Icon.sfSymbol("keyboard"),
        accessory: Accessory.text(fmtCount(ks), true),
        action: Action.copy(String(ks)),
      },
    },
    {
      type: "list",
      item: {
        id: "stat-dings",
        title: "Dings",
        icon: Icon.sfSymbol("bell"),
        accessory: Accessory.text(fmtCount(di), true),
        action: Action.copy(String(di)),
      },
    },
    {
      type: "list",
      item: {
        id: "stat-clicks",
        title: "Clicks",
        icon: Icon.sfSymbol("computermouse"),
        accessory: Accessory.text(fmtCount(cl), true),
        action: Action.copy(String(cl)),
      },
    },
  ];

  const sinceLabel = trackingSince
    ? ` · Since ${trackingSince.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })}`
    : "";

  const sections: PluginResultItem[] = [
    {
      id: "total-usage",
      title: `Total Usage${sinceLabel}`,
      rows: usageRows,
    },
  ];

  const switches = (data.favouriteSwitches ?? [])
    .map((s) => ({ name: s.name ?? "?", count: Number(s.keystrokes ?? s.count ?? 0) }))
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count);

  if (switches.length > 0) {
    sections.push({
      id: "favourite-switches",
      title: "Favourite Switches",
      rows: switches.map((s) => ({
        type: "list",
        item: {
          id: `fav-${s.name.toLowerCase().replace(/ /g, "-")}`,
          title: s.name,
          icon: switchIconForName(s.name),
          accessory: Accessory.text(fmtCount(s.count), true),
          action: Action.copy(String(s.count)),
        },
      })),
    });
  }

  return sections;
}

// ── routing ──────────────────────────────────────────────────────────────────

async function route(query: PluginQuery, ctx: PluginContext): Promise<PluginListItem[]> {
  let appPath: string;
  try {
    appPath = await findKlackApp(ctx);
  } catch (err) {
    return [toErrorItem(err)];
  }

  const raw = query.raw.trim();

  const vol = parseVolume(raw);
  if (vol !== null) {
    const label = volumeLabel(vol);
    return [
      {
        id: `set-vol-${vol}`,
        title: `Set Volume to ${vol}%`,
        subtitle: label || undefined,
        icon: Icon.sfSymbol(speakerIcon(vol)),
        action: klackAction(appPath, ["volume", String(vol)]),
      },
    ];
  }

  let state: KlackState | null = null;
  try {
    state = await getState(ctx, appPath);
  } catch {
    // Fall back to stateless items if reading Klack status fails.
  }

  const switchItems = buildSwitchItems(appPath, state?.switch);
  if (/^sw(itch)?\s*/i.test(raw)) {
    return filter(switchItems, raw.replace(/^sw(itch)?\s*/i, ""));
  }

  const volumeItems = buildVolumeItems(appPath, state?.volume);
  if (/^vol(ume)?\s*/i.test(raw)) {
    return filter(volumeItems, raw.replace(/^vol(ume)?\s*/i, ""));
  }

  const mainItems = buildMainItems(appPath, state);
  if (!raw) return [...mainItems, ...switchItems, ...volumeItems];

  const q = raw.toLowerCase();
  return [
    ...filter(mainItems, q),
    ...filter(switchItems, q),
    ...filter(volumeItems, q),
  ];
}

// ── plugin ───────────────────────────────────────────────────────────────────

export default definePlugin({
  metadata: {
    id: "com.kepler.klack",
    name: "Klack",
    version: "1.2.2",
    author: "Kepler Team",
    description:
      "Control Klack mechanical keyboard typing sounds on Mac: toggle it, pick a switch sound set, set the volume and view keystroke stats.",
    icon: Icon.asset("icon.png"),
    permissions: ["process", "appleScript"],
  },

  searchModes: [
    Command.search({
      id: "klack",
      title: "Klack",
      keywords: ["klack", "keyboard", "sound", "typing", "switch", "volume", "sleep", "wake"],
      shortcutPrefix: "klack",
      placeholder: "Search commands, switches, or volume…",
      run: route,
    }),
    Command.search({
      id: "klack-stats",
      title: "Klack Stats",
      keywords: ["klack", "stats", "statistics", "keystrokes", "dings", "clicks"],
      shortcutPrefix: "ks",
      placeholder: "Klack usage statistics",
      async run(_query, ctx) {
        try {
          return buildStatsItems(await loadStats(ctx));
        } catch (err) {
          return [toErrorItem(err)];
        }
      },
      async sectionedResults(_query, ctx) {
        try {
          return buildStatsSectionedResults(await loadStats(ctx));
        } catch (err) {
          const item = toErrorItem(err);
          return [
            {
              id: "stats-error",
              title: item.title,
              rows: [{ type: "list", item }],
            },
          ];
        }
      },
    }),
  ],
});
