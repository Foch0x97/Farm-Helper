const test = require('node:test');
const assert = require('node:assert/strict');
const { stripAnsi, redactString, shouldColorizeConsole } = require('../dist/services/logger');

test('stripAnsi and redactString remove ANSI escape codes and null bytes while keeping Chinese text', () => {
    const raw = '\u001b[32minfo\u001b[39m [餐厅] 自动雇佣 麦麦\u0000 ?token=secret123';
    assert.equal(stripAnsi(raw), 'info [餐厅] 自动雇佣 麦麦 ?token=secret123');
    assert.equal(redactString(raw), 'info [餐厅] 自动雇佣 麦麦 ?token=[REDACTED]');
});

test('shouldColorizeConsole disables colors for NO_COLOR, launcher-managed, and non-TTY streams', () => {
    const prevLogColor = process.env.LOG_COLOR;
    const prevNoColor = process.env.NO_COLOR;
    const prevLauncher = process.env.FARM_LAUNCHER_MANAGED;
    const origIsTTY = process.stdout.isTTY;

    try {
        delete process.env.LOG_COLOR;
        delete process.env.FARM_LAUNCHER_MANAGED;
        process.env.NO_COLOR = '1';
        process.stdout.isTTY = true;
        assert.equal(shouldColorizeConsole(), false);

        delete process.env.NO_COLOR;
        process.env.FARM_LAUNCHER_MANAGED = '1';
        assert.equal(shouldColorizeConsole(), false);

        delete process.env.FARM_LAUNCHER_MANAGED;
        process.stdout.isTTY = false;
        assert.equal(shouldColorizeConsole(), false);

        process.stdout.isTTY = true;
        assert.equal(shouldColorizeConsole(), true);

        process.stdout.isTTY = false;
        process.env.LOG_COLOR = '1';
        assert.equal(shouldColorizeConsole(), true);
    } finally {
        if (prevLogColor === undefined) delete process.env.LOG_COLOR;
        else process.env.LOG_COLOR = prevLogColor;
        if (prevNoColor === undefined) delete process.env.NO_COLOR;
        else process.env.NO_COLOR = prevNoColor;
        if (prevLauncher === undefined) delete process.env.FARM_LAUNCHER_MANAGED;
        else process.env.FARM_LAUNCHER_MANAGED = prevLauncher;
        process.stdout.isTTY = origIsTTY;
    }
});
