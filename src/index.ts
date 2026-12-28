import {
  definePlugin,
  Command,
  Action,
  Icon,
  Accessory,
} from "@kepler-app/plugin-sdk";
import type { PluginContext, PluginIcon, PluginListItem, PluginQuery, PluginResultItem, PluginResultRow } from "@kepler-app/plugin-sdk";

// ── constants ────────────────────────────────────────────────────────────────

const BRANDS = [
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

const ALL_SWITCHES: { name: string; icon: string | undefined }[] = [
  { name: "None", icon: undefined },
  ...BRANDS.flatMap((b) => b.switches.map((s) => ({ name: s.name as string, icon: s.icon as string }))),
];

const VOLUME_STEPS = Array.from({ length: 21 }, (_, i) => i * 5);

// ── helpers ──────────────────────────────────────────────────────────────────

function tell(cmd: string): string {
  return `tell application "Klack" to ${cmd}`;
}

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

// ── item builders ────────────────────────────────────────────────────────────

function buildPowerItem(enabled: boolean | null): PluginListItem {
  if (enabled === true) {
    return {
      id: "turn-off",
      title: "Turn Klack Off",
      subtitle: "Disable Klack",
      icon: Icon.sfSymbol("speaker.slash"),
      action: Action.appleScript(tell("turn off")),
    };
  }

  if (enabled === false) {
    return {
      id: "turn-on",
      title: "Turn Klack On",
      subtitle: "Enable Klack",
      icon: Icon.sfSymbol("speaker.wave.3"),
      action: Action.appleScript(tell("turn on")),
    };
  }

  return {
    id: "toggle",
    title: "Toggle Klack",
    subtitle: "Unable to determine current status",
    icon: Icon.sfSymbol("power"),
    action: Action.appleScript(tell("toggle")),
  };
}

const MAIN_ITEMS: PluginListItem[] = [
  {
    id: "wake-up",
    title: "Wake Klack",
    subtitle: "Wake Klack from sleep",
    icon: Icon.sfSymbol("moon.zzz"),
    action: Action.appleScript(tell("wake up")),
  },
  {
    id: "vol-soft",
    title: "Set Volume to Soft",
    subtitle: "30%",
    icon: Icon.sfSymbol("speaker.wave.1"),
    action: Action.appleScript(tell("volume 30")),
  },
  {
    id: "vol-balanced",
    title: "Set Volume to Balanced",
    subtitle: "60%",
    icon: Icon.sfSymbol("speaker.wave.2"),
    action: Action.appleScript(tell("volume 60")),
  },
  {
    id: "vol-loud",
    title: "Set Volume to Loud",
    subtitle: "90%",
    icon: Icon.sfSymbol("speaker.wave.3"),
    action: Action.appleScript(tell("volume 90")),
  },
];

const SWITCH_ITEMS: PluginListItem[] = ALL_SWITCHES.map((s) => ({
  id: `switch-${s.name.toLowerCase().replace(/ /g, "-")}`,
  title: s.name === "None" ? "No Switch" : s.name,
  subtitle: s.name === "None" ? "Disable switch sounds" : "Set as active switch",
  icon: s.icon ? Icon.asset(s.icon) : Icon.sfSymbol("xmark.circle"),
  action: Action.appleScript(tell(`switch ${s.name.toLowerCase()}`)),
}));

const VOLUME_ITEMS: PluginListItem[] = VOLUME_STEPS.map((v) => {
  const label = volumeLabel(v);
  return {
    id: `volume-${v}`,
    title: `${v}%`,
    subtitle: label || undefined,
    icon: Icon.sfSymbol(speakerIcon(v)),
    action: Action.appleScript(tell(`volume ${v}`)),
  };
});

// ── stats ────────────────────────────────────────────────────────────────────

type StatsData = {
  statsEnabled?: boolean;
  hasStatsPermission?: boolean;
  keystrokes?: number;
  dings?: number;
  clicks?: number;
  favouriteSwitches?: Array<{ name?: string; keystrokes?: number; count?: number }>;
};

const NF = new Intl.NumberFormat("en-US");
function fmtCount(n: number): string {
  return n === 0 ? "—" : NF.format(n);
}

function switchIconForName(name: string): PluginIcon {
  const s = ALL_SWITCHES.find((sw) => sw.name === name);
  return s?.icon ? Icon.asset(s.icon) : Icon.sfSymbol("keyboard");
}

function buildStatsItems(data: StatsData): PluginListItem[] {
  if (data.statsEnabled === false) {
    return [
      {
        id: "stats-disabled",
        title: "Stats are disabled",
        subtitle: "Enable stats in Klack preferences",
        icon: Icon.sfSymbol("chart.bar.xmark"),
        action: Action.appleScript(`tell application "Klack" to activate`),
      },
    ];
  }

  if (data.hasStatsPermission === false) {
    return [
      {
        id: "stats-no-permission",
        title: "Stats permission required",
        subtitle: "Grant permission in Klack preferences",
        icon: Icon.sfSymbol("lock.shield"),
        action: Action.appleScript(`tell application "Klack" to activate`),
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
      accessory: Accessory.badge(fmtCount(ks), true),
      action: Action.copy(String(ks)),
    },
    {
      id: "stat-dings",
      title: "Dings",
      icon: Icon.sfSymbol("bell"),
      accessory: Accessory.badge(fmtCount(di), true),
      action: Action.copy(String(di)),
    },
    {
      id: "stat-clicks",
      title: "Clicks",
      icon: Icon.sfSymbol("computermouse"),
      accessory: Accessory.badge(fmtCount(cl), true),
      action: Action.copy(String(cl)),
    },
  ];

  if (switches.length > 0) {
    for (const s of switches) {
      items.push({
        id: `fav-${s.name.toLowerCase().replace(/ /g, "-")}`,
        title: s.name,
        icon: switchIconForName(s.name),
        accessory: Accessory.badge(fmtCount(s.count), true),
        action: Action.copy(String(s.count)),
      });
    }
  }

  return items;
}

function buildStatsSectionedResults(data: StatsData): PluginResultItem[] {
  if (data.statsEnabled === false || data.hasStatsPermission === false) {
    return [
      {
        id: "stats-status",
        title: "Stats",
        rows: buildStatsItems(data).map((item) => ({ type: "list", item })),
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
        accessory: Accessory.badge(fmtCount(ks), true),
        action: Action.copy(String(ks)),
      },
    },
    {
      type: "list",
      item: {
        id: "stat-dings",
        title: "Dings",
        icon: Icon.sfSymbol("bell"),
        accessory: Accessory.badge(fmtCount(di), true),
        action: Action.copy(String(di)),
      },
    },
    {
      type: "list",
      item: {
        id: "stat-clicks",
        title: "Clicks",
        icon: Icon.sfSymbol("computermouse"),
        accessory: Accessory.badge(fmtCount(cl), true),
        action: Action.copy(String(cl)),
      },
    },
  ];

  const sections: PluginResultItem[] = [
    {
      id: "total-usage",
      title: "Total Usage · Tracking since Apr 30, 2026",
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
          accessory: Accessory.badge(fmtCount(s.count), true),
          action: Action.copy(String(s.count)),
        },
      })),
    });
  }

  return sections;
}

// ── routing ──────────────────────────────────────────────────────────────────

async function route(query: PluginQuery, ctx: PluginContext): Promise<PluginListItem[]> {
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
        action: Action.appleScript(tell(`volume ${vol}`)),
      },
    ];
  }

  if (/^sw(itch)?\s*/i.test(raw)) {
    return filter(SWITCH_ITEMS, raw.replace(/^sw(itch)?\s*/i, ""));
  }

  if (/^vol(ume)?\s*/i.test(raw)) {
    return filter(VOLUME_ITEMS, raw.replace(/^vol(ume)?\s*/i, ""));
  }

  let enabled: boolean | null = null;
  try {
    const status = (await ctx.appleScript.run(tell("current status"))).trim().toLowerCase();
    enabled = status === "true" ? true : status === "false" ? false : null;
  } catch {
    // Use the labelled toggle fallback when Klack status cannot be read.
  }

  const mainItems = [buildPowerItem(enabled), ...MAIN_ITEMS];
  if (!raw) return [...mainItems, ...SWITCH_ITEMS, ...VOLUME_ITEMS];

  const q = raw.toLowerCase();
  return [
    ...filter(mainItems, q),
    ...filter(SWITCH_ITEMS, q),
    ...filter(VOLUME_ITEMS, q),
  ];
}

// ── plugin ───────────────────────────────────────────────────────────────────

export default definePlugin({
  metadata: {
    id: "com.kepler.klack",
    name: "Klack",
    version: "1.0.0",
    author: "Kepler Team",
    description: "Control Klack for macOS - toggle sounds, pick a switch, set volume.",
    icon: Icon.asset("icon.png"),
    permissions: ["appleScript"],
  },

  searchModes: [
    Command.search({
      id: "klack",
      title: "Klack",
      keywords: ["klack", "keyboard", "sound", "typing", "switch", "volume"],
      shortcutPrefix: "klack",
      run: route,
    }),
    Command.search({
      id: "klack-stats",
      title: "Klack Stats",
      keywords: ["klack", "stats", "statistics", "keystrokes", "dings", "clicks"],
      shortcutPrefix: "ks",
      async run(_query, ctx) {
        try {
          const stats = await ctx.appleScript.run(tell("current stats"));
          const data = JSON.parse(stats) as StatsData;
          return buildStatsItems(data);
        } catch (e) {
          const msg = typeof e === "string" ? e : (e as Error)?.message ?? "Make sure Klack is running and has permissions";
          const items: PluginListItem[] = [
            {
              id: "stats-error",
              title: "Could not retrieve stats",
              subtitle: msg,
              icon: Icon.sfSymbol("exclamationmark.triangle"),
            },
          ];
          if (msg.includes("Automation")) {
            items.push({
              id: "open-settings",
              title: "Open Privacy & Security",
              subtitle: "Grant Kepler automation permission for Klack in System Settings",
              icon: Icon.sfSymbol("lock.shield"),
              action: Action.url("x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"),
            });
          }
          return items;
        }
      },
      async sectionedResults(_query, ctx) {
        try {
          const stats = await ctx.appleScript.run(tell("current stats"));
          const data = JSON.parse(stats) as StatsData;
          return buildStatsSectionedResults(data);
        } catch (e) {
          const msg =
            typeof e === "string" ? e : (e as Error)?.message ?? "Make sure Klack is running and has permissions";
          const items: PluginResultItem[] = [
            {
              id: "stats-error",
              title: "Could not retrieve stats",
              rows: [
                {
                  type: "list",
                  item: {
                    id: "stats-error-item",
                    title: "Error",
                    subtitle: msg,
                    icon: Icon.sfSymbol("exclamationmark.triangle"),
                  },
                },
              ],
            },
          ];
          if (msg.includes("Automation")) {
            items[0].rows.push({
              type: "list",
              item: {
                id: "open-settings",
                title: "Open Privacy & Security",
                subtitle: "Grant Kepler automation permission for Klack in System Settings",
                icon: Icon.sfSymbol("lock.shield"),
                action: Action.url("x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"),
              },
            });
          }
          return items;
        }
      },
    }),
  ],
});
