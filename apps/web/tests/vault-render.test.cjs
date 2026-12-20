const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const path = require('node:path');
const Module = require('node:module');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const filename = path.join(__dirname, 'vault-view.cjs');
const source = buildSync({
  stdin: {
    resolveDir: path.join(__dirname, '../src'),
    contents: `export { Workspace } from './workspace';
      export { ConfigEditor } from './config-editor';
      export { SceneContext } from './nexus/scene-context';
      export { newProfile } from './profiles';
      export { prependConfigs, versionOf } from './config-history';`,
  },
  platform: 'node', bundle: true, format: 'cjs', write: false, jsx: 'automatic',
  external: ['react'], loader: { '.webp': 'empty' },
  define: { 'import.meta.env': '{}' },
}).outputFiles[0].text;

for (const language of ['en', 'ro']) {
  test(`local vault renders in ${language} and exposes linked scenes only with a desktop provider`, () => {
    const records = new Map([['nexus:language', language]]);
    global.window = {};
    global.localStorage = {
      getItem: key => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    };
    const compiled = new Module(filename, module);
    compiled.paths = module.paths;
    compiled._compile(source, filename);
    const { Workspace, ConfigEditor, SceneContext, newProfile, prependConfigs, versionOf } = compiled.exports;
    const render = (component, props = {}) => renderToStaticMarkup(React.createElement(component, props));
    const english = language === 'en';
    assert.match(render(Workspace), english ? /Your first profile/ : /Primul tău profil/);
    const profile = { ...newProfile('local'), name: 'Custom profile', game: 'Custom game' };
    records.set('gear-vault:local:profiles', JSON.stringify([profile]));
    const web = render(Workspace);
    assert.match(web, /Custom game/);
    assert.match(web, english ? /Config &amp; crosshair/ : /Config și țintă/);
    const value = { scenes: [{ id: 'scene-id', name: 'My game scene' }], busy: false };
    const desktop = () => render(SceneContext.Provider, { value, children: React.createElement(Workspace) });
    assert.match(desktop(), english ? /Link scene/ : /Asociază o scenă/);
    records.set('gear-vault:local:launcher:' + profile.id, JSON.stringify('scene-id'));
    assert.match(desktop(), /My game scene/);
    assert.doesNotMatch(render(Workspace), /My game scene/);

    prependConfigs('local', profile.id, [], [versionOf({ crosshair: 'aim-data', autoexec: 'echo <hi>' }, 'Version one')]);
    const html = render(ConfigEditor, { owner: 'local', profile: profile.id, dirty: false });
    assert.match(html, /aim-data/);
    assert.match(html, /echo &lt;hi&gt;/);
    assert.match(html, /Version one/);
    assert.match(html, english ? /Save version/ : /Salvează versiunea/);
  });
}
