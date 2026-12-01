const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');
const contributors = [
    'cncjs-controller', 'cncjs-conventions', 'cncjs-i18n', 'cncjs-pr',
    'cncjs-technical-writing', 'cncjs-version', 'cncjs-workspace'
];

function read(file) {
    return fs.readFileSync(file, 'utf8');
}

function localLinks(file) {
    return Array.from(read(file).matchAll(/\]\(([^ \t\r\n)#]+)(?:#[^)]*)?\)/g), ([, target]) => target)
        .filter(target => !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target))
        .map(decodeURIComponent);
}

function containedPath(base, target) {
    const candidate = path.resolve(base, target);
    const relative = path.relative(base, candidate);
    assert.ok(relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative),
        `${target} escapes ${base}`);
    return candidate;
}

function checkMarkdownLinks(file, base) {
    const links = localLinks(file);
    for (const link of links) {
        const target = containedPath(base, path.relative(base, path.resolve(path.dirname(file), link)));
        containedPath(fs.realpathSync(base), fs.realpathSync(target));
        assert.ok(fs.statSync(target).isFile(), `${link} is not a file`);
    }
    return links;
}

test('checkout-native contributor skills resolve through both adapters', () => {
    const canonical = path.join(root, 'internal/skills');
    assert.deepEqual(fs.readdirSync(canonical, { withFileTypes: true })
        .filter(entry => entry.isDirectory()).map(entry => entry.name).sort(), contributors);
    assert.throws(() => fs.lstatSync(path.join(root, 'skills')), { code: 'ENOENT' });

    for (const client of ['.agents', '.claude']) {
        const adapter = path.join(root, client, 'skills');
        assert.deepEqual(fs.readdirSync(adapter).sort(), contributors);
        for (const name of contributors) {
            const link = path.join(adapter, name);
            assert.equal(fs.readlinkSync(link), `../../internal/skills/${name}`);
            const entry = path.join(link, 'SKILL.md');
            assert.match(read(entry), new RegExp(`^name: ${name}$`, 'm'));
            assert.equal(fs.realpathSync(entry), path.join(fs.realpathSync(canonical), name, 'SKILL.md'));
            checkMarkdownLinks(entry, root);
        }
    }

    assert.deepEqual(checkMarkdownLinks(path.join(root, 'AGENTS.md'), root), ['internal/skills/README.md']);
    assert.match(read(path.join(root, 'CLAUDE.md')), /^@AGENTS\.md$/m);
    assert.deepEqual(checkMarkdownLinks(path.join(canonical, 'README.md'), root)
        .filter(link => link.endsWith('/SKILL.md')), contributors.map(name => `${name}/SKILL.md`));
    const guide = path.join(root, 'CONTRIBUTING.md');
    const guideLinks = checkMarkdownLinks(guide, root);
    for (const link of ['internal/skills/README.md', 'internal/skills/cncjs-pr/references/pull-requests.md',
        'internal/skills/cncjs-pr/references/changesets.md']) {
        assert.ok(guideLinks.includes(link), `${link} is not linked from CONTRIBUTING.md`);
    }
    assert.match(read(guide), /^## Contributor Skills$/m);
});

const plugins = {
    'cncjs-custom-widget': 'Develop external custom widgets for CNCjs.',
    'cncjs-pendant': 'Develop read-only CNCjs pendants and status integrations.'
};
const pluginNames = Object.keys(plugins);
const author = { name: 'CNCjs' };

function readJson(file) {
    return JSON.parse(read(file));
}

function checkPlugin(bundle, name) {
    const manifest = readJson(path.join(bundle, '.claude-plugin/plugin.json'));
    assert.deepEqual(manifest, {
        name,
        version: '0.1.0',
        description: plugins[name],
        author,
        license: 'MIT',
        repository: 'https://github.com/cncjs/cncjs',
        skills: [`./skills/${name}`]
    });
    const skills = path.join(bundle, 'skills');
    assert.deepEqual(fs.readdirSync(skills), [name]);
    const skill = containedPath(bundle, manifest.skills[0]);
    const entry = path.join(skill, 'SKILL.md');
    assert.match(read(entry), new RegExp(`^name: ${name}$`, 'm'));
    const routes = checkMarkdownLinks(entry, bundle);
    const references = path.join(skill, 'references');
    assert.deepEqual(routes.sort(), fs.readdirSync(references).sort().map(file => `references/${file}`));
    for (const route of routes) {
        checkMarkdownLinks(path.join(skill, route), bundle);
    }
    return entry;
}

test('both marketplaces expose exactly the two standalone plugins', () => {
    assert.ok(pluginNames.every(name => !contributors.includes(name)));
    const sourceFor = name => `./plugins/${name}`;
    assert.deepEqual(fs.readdirSync(path.join(root, 'plugins')).sort(), ['README.md', ...pluginNames]);
    assert.deepEqual(readJson(path.join(root, '.claude-plugin/marketplace.json')), {
        name: 'cncjs',
        owner: author,
        metadata: { description: 'AI skills for external CNCjs widgets and read-only status integrations.' },
        plugins: pluginNames.map(name => ({
            name,
            source: sourceFor(name),
            description: plugins[name],
            version: '0.1.0',
            author,
            category: 'development'
        }))
    });
    assert.deepEqual(readJson(path.join(root, '.agents/plugins/marketplace.json')), {
        name: 'cncjs',
        interface: { displayName: 'CNCjs' },
        plugins: pluginNames.map(name => ({
            name,
            source: { source: 'local', path: sourceFor(name) },
            policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
            category: 'Developer Tools'
        }))
    });
});

for (const name of pluginNames) {
    test(`${name} resolves independently and rejects missing or escaping resources`, t => {
        const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cncjs-plugin-'));
        t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
        const bundle = path.join(temp, name);
        fs.cpSync(path.join(root, 'plugins', name), bundle, { recursive: true, verbatimSymlinks: true });
        // Check all entries, not only files linked from the skill.
        for (const relative of fs.readdirSync(bundle, { recursive: true })) {
            containedPath(bundle, fs.realpathSync(path.join(bundle, relative)));
        }
        const entry = checkPlugin(bundle, name);
        const original = read(entry);
        fs.writeFileSync(entry, `${original}\n[Missing](references/missing.md)\n`);
        assert.throws(() => checkPlugin(bundle, name), { code: 'ENOENT' });

        const outside = path.join(temp, 'outside.md');
        fs.writeFileSync(outside, '# Outside the plugin\n');
        fs.writeFileSync(entry, `${original}\n[Outside](../../../outside.md)\n`);
        assert.throws(() => checkPlugin(bundle, name), /escapes/);
        fs.symlinkSync(outside, path.join(path.dirname(entry), 'references/outside.md'));
        fs.writeFileSync(entry, `${original}\n[Outside](references/outside.md)\n`);
        assert.throws(() => checkPlugin(bundle, name), /escapes/);
    });
}

test('README separates consumer and contributor navigation and documents each client', () => {
    const home = path.join(root, 'README.md');
    assert.match(read(home), /^### AI plugin marketplace\n\n[^\n]*\]\(plugins\/README\.md\)/m);
    assert.match(read(home), /^### Contributor skills\n\n[^\n]*\]\(internal\/skills\/README\.md\)/m);
    const catalog = path.join(root, 'plugins/README.md');
    assert.deepEqual(checkMarkdownLinks(catalog, root), pluginNames.map(name => `${name}/skills/${name}/SKILL.md`));
    const [, installation, upgrade] = read(catalog).split(/^## (?:Installation|Upgrade)\n/m);
    const commands = section => section.match(/^(?:claude|codex|omp) plugin .+$/gm);
    assert.deepEqual(commands(installation), [['claude', 'install'], ['codex', 'add'], ['omp', 'install']]
        .flatMap(([client, install]) => [
            `${client} plugin marketplace add https://github.com/cncjs/cncjs.git`,
            ...pluginNames.map(name => `${client} plugin ${install} ${name}@cncjs`)
        ]));
    assert.deepEqual(commands(upgrade), [
        'claude plugin marketplace update cncjs',
        "claude plugin update '<plugin-name>@cncjs'",
        'codex plugin marketplace upgrade cncjs',
        'codex plugin list --marketplace cncjs --json',
        "codex plugin remove '<plugin-name>@cncjs'",
        "codex plugin add '<plugin-name>@cncjs'",
        'omp plugin marketplace update cncjs',
        "omp plugin upgrade '<plugin-name>@cncjs'"
    ]);
});
