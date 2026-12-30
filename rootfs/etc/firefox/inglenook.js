// inglenook: settings Firefox policies can't set. Loaded by Debian's Firefox
// from /etc/firefox/*.js.
// Page console messages to stdout, so the kiosk log (journalctl) shows them.
pref("devtools.console.stdout.content", true);
// No "Firefox is being controlled remotely"/crash restore prompts on a TV.
pref("toolkit.startup.max_resumed_crashes", -1);
pref("browser.startup.homepage_override.mstone", "ignore");
// Our own extension (remote@inglenook.tv) is unsigned and lives in the
// system extension folder, /usr/share/mozilla/extensions/{ec8030f7-...}/,
// which this Debian build allows unsigned (MOZ_UNSIGNED_SYSTEM_SCOPE). Load
// that scope (8) besides profile (1) and app (4), and don't auto-disable new
// extensions there.
pref("extensions.enabledScopes", 13);
pref("extensions.autoDisableScopes", 3);
