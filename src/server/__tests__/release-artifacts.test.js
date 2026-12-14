/* eslint-env jest */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import yaml from 'js-yaml';

describe('release artifact dispatch', () => {
    let tempDir;
    let script;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cncjs-release-test-'));
        const workflow = yaml.load(fs.readFileSync(path.resolve('.github/workflows/ci-release-artifacts.yml'), 'utf8'));
        script = workflow.jobs.dispatch.steps[0].run;
        fs.writeFileSync(path.join(tempDir, 'gh'), `#!/bin/bash
printf '%s\n' "$*" >> "$CALLS"
if [[ "$*" == *releases/latest* ]]; then echo v1.14.3; fi
if [[ "$*" == *dispatches* ]]; then echo 123; fi
`);
        fs.chmodSync(path.join(tempDir, 'gh'), 0o755);
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('refuses to dispatch Docker for an older release', () => {
        const result = spawnSync('bash', ['-c', script], {
            env: {
                ...process.env,
                PATH: `${tempDir}${path.delimiter}${process.env.PATH}`,
                CALLS: path.join(tempDir, 'calls'),
                GITHUB_REPOSITORY: 'cncjs/cncjs',
                RELEASE_TAG: 'v1.14.2',
                TARGET: 'docker',
                WORKFLOW: 'ci-docker-hub.yml'
            },
            encoding: 'utf8'
        });

        expect(result.status).not.toBe(0);
        expect(fs.readFileSync(path.join(tempDir, 'calls'), 'utf8')).not.toContain('/dispatches');
    });
});
