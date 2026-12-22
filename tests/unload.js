// The whole plugin in a headless shell of its own: taken down with an edit not
// yet saved, and started where nothing has been made yet. Needs Quickshell and
// Omarchy's own QML modules; without them it says so.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')

const root = path.join(__dirname, '..')
const omarchy = process.env.OMARCHY_PATH || '/usr/share/omarchy'
if (spawnSync('qs', ['--version']).error || !fs.existsSync(path.join(omarchy, 'shell/Commons'))) {
  if (process.env.OMARCHYFORM_STRICT) { console.error('quickshell (qs) and Omarchy are required here'); process.exit(1) }
  console.log('skipped: the plugin as a whole needs quickshell (qs) and Omarchy')
  process.exit(0)
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omarchyform-unload-'))
try {
  for (const file of fs.readdirSync(root).filter(f => /\.(qml|js|sh|py)$|^manifest\.json$/.test(f)))
    fs.copyFileSync(path.join(root, file), path.join(dir, file))
  // The fullscreen surface has no offscreen counterpart. Nothing here opens one,
  // but its type has to exist for the rest to load.
  const main = path.join(dir, 'Omarchyform.qml')
  fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace('      PanelWindow {', '      FloatingWindow {')
    .replace(/^ {8}(WlrLayershell\.|exclusionMode:|anchors \{ top: true;).*\n/gm, ''))
  fs.cpSync(path.join(root, 'kit'), path.join(dir, 'kit'), { recursive: true })
  for (const module of ['Commons', 'Ui']) fs.cpSync(path.join(omarchy, 'shell', module), path.join(dir, module), { recursive: true })
  fs.mkdirSync(path.join(dir, 'services'))
  fs.copyFileSync(path.join(omarchy, 'shell/services/PluginShellApi.qml'), path.join(dir, 'services/PluginShellApi.qml'))
  for (const scenario of ['unload', 'freshstart']) {
    const home = path.join(dir, 'home-' + scenario), run = path.join(dir, 'run-' + scenario)
    fs.mkdirSync(home)
    fs.mkdirSync(run, { mode: 0o700 })
    fs.copyFileSync(path.join(__dirname, 'qml/tst_' + scenario + '.qml'), path.join(dir, scenario + '.qml'))
    const out = spawnSync('qs', ['--no-color', '-p', path.join(dir, scenario + '.qml')], {
      encoding: 'utf8', timeout: 30000,
      env: { ...process.env, HOME: home, XDG_RUNTIME_DIR: run, WAYLAND_DISPLAY: '', DISPLAY: '', QT_QPA_PLATFORM: 'offscreen',
        QT_QPA_PLATFORMTHEME: '', QT_QUICK_CONTROLS_STYLE: 'Basic', OMARCHY_LANGUAGE_FILE: path.join(home, 'no-language') }
    })
    const said = (out.stdout || '') + (out.stderr || '')
    if (out.error || out.status !== 0 || !said.includes(scenario.toUpperCase() + '_TESTS_PASSED') || /FAIL:|TypeError|ReferenceError/.test(said)) {
      console.error(scenario + ' failed\n' + said, out.error || '')
      process.exitCode = 1
    } else console.log('ok — ' + (scenario === 'unload' ? 'an edit not saved when the shell takes the plugin down is kept' : 'a fresh install opens its first board editable'))
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }) }
