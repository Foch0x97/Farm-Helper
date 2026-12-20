const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const net = require('node:net');
const test = require('node:test');
const { setTimeout: wait } = require('node:timers/promises');
const { openWsPingKeepAlive } = require('../dist/services/wx-login/channels/ws');

async function server(t, respond) {
    let pingCount = 0;
    let resolveClosed;
    const closed = new Promise(resolve => { resolveClosed = resolve; });
    const sockets = new Set();
    const service = net.createServer(socket => {
        sockets.add(socket);
        socket.on('error', () => {});
        socket.on('close', () => { sockets.delete(socket); resolveClosed(); });
        let buffer = Buffer.alloc(0), upgraded = false;
        socket.on('data', chunk => {
            buffer = Buffer.concat([buffer, chunk]);
            if (!upgraded) {
                const end = buffer.indexOf('\r\n\r\n');
                if (end < 0) return;
                const key = /Sec-WebSocket-Key: (.+)\r\n/i.exec(buffer.toString())[1];
                const accept = crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
                socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
                buffer = buffer.subarray(end + 4); upgraded = true;
            }
            while (buffer.length >= 6) {
                const opcode = buffer[0] & 15, len = buffer[1] & 127;
                if (buffer.length < 6 + len) return;
                buffer = buffer.subarray(6 + len);
                if (opcode === 9) {
                    pingCount++;
                    if (pingCount === 1) socket.write(Buffer.from([0x8a, 0]));
                    else if (respond) {
                        // 分片到达的 PONG 前夹一个服务端 PING，验证缓冲和控制帧处理。
                        socket.write(Buffer.from([0x89, 0, 0x8a]));
                        setTimeout(() => { if (!socket.destroyed) socket.write(Buffer.from([0])); }, 5);
                    }
                }
            }
        });
    });
    await new Promise(resolve => service.listen(0, '127.0.0.1', resolve));
    t.after(async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => service.close(resolve)); });
    return { url: `ws://127.0.0.1:${service.address().port}/subscribe`, pings: () => pingCount, closed };
}

test('订阅首个PONG后，持续保活超时会关闭连接以便上层重连', async t => {
    const remote = await server(t, false);
    const connection = await openWsPingKeepAlive(remote.url, 'synthetic', 1000, {}, { keepAliveIntervalMs: 20, pongTimeoutMs: 40, maxLifetimeMs: 1000 });
    t.after(() => connection.close());
    await wait(150);
    assert.equal(connection.isOpen(), false);
    assert.equal(remote.pings(), 2);
});
test('分片PONG、服务端PING和后续心跳保持可用，主动关闭后停止发送', async t => {
    const remote = await server(t, true);
    const connection = await openWsPingKeepAlive(remote.url, 'synthetic', 1000, {}, { keepAliveIntervalMs: 25, pongTimeoutMs: 1000, maxLifetimeMs: 3000 });
    t.after(() => connection.close());
    // 等待实际心跳事件；并发构建时固定150ms不能保证事件循环已处理三次心跳。
    const deadline = Date.now() + 1500;
    while (remote.pings() < 3 && connection.isOpen() && Date.now() < deadline) await wait(20);
    assert.equal(connection.isOpen(), true);
    assert.ok(remote.pings() >= 3);
    connection.close();
    await remote.closed;
    const previous = remote.pings();
    await wait(80);
    assert.equal(remote.pings(), previous);
});
