import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

/**
 * 极简 WebSocket 客户端：只为「发起一帧并等到应答」服务（扫码会话激活）。
 * 不做多帧分片、关闭握手与消息队列，读到目标帧或超时立即断开。
 */

export interface WsUrl {
    host: string;
    port: number;
    path: string;
    tls: boolean;
}

export function parseWsUrl(rawUrl: string): WsUrl {
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error(`invalid WebSocket URL: ${rawUrl}`);
    }
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
        throw new Error(`unsupported WebSocket scheme: ${parsed.protocol}`);
    }
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === 'wss:' ? 443 : 80;
    if (!Number.isSafeInteger(port) || port <= 0) throw new Error(`invalid WebSocket port: ${parsed.port}`);
    return {
        host: parsed.hostname,
        port,
        path: `${parsed.pathname}${parsed.search}` || '/',
        tls: parsed.protocol === 'wss:',
    };
}

/** RFC 6455 客户端帧：必须带掩码。这里只需要小负载的控制帧。 */
export function encodeClientFrame(opcode: number, payload: Buffer): Buffer {
    const mask = crypto.randomBytes(4);
    const masked = Buffer.from(payload);
    for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i & 3];
    const header: number[] = [0x80 | opcode];
    if (payload.length < 126) {
        header.push(0x80 | payload.length);
    } else if (payload.length <= 0xFFFF) {
        header.push(0x80 | 126, payload.length >> 8, payload.length & 0xFF);
    } else {
        header.push(0x80 | 127);
        const big = Buffer.alloc(8);
        big.writeUInt32BE(payload.length >>> 0, 4);
        header.push(...big);
    }
    return Buffer.concat([Buffer.from(header), Buffer.from(mask), masked]);
}

/** 单次握手 + 发一帧 + 等待指定 opcode 的应答帧，读完即断开。 */
export function wsRoundTrip(
    rawUrl: string,
    opcode: number,
    payload: Buffer,
    expectOpcode: number,
    timeoutMs: number,
    extraHeaders: Record<string, string> = {},
): Promise<{ opcode: number; payload: Buffer }> {
    const target = parseWsUrl(rawUrl);
    return new Promise((resolve, reject) => {
        let settled = false;
        let socket: net.Socket;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = (error: Error | null, reply?: { opcode: number; payload: Buffer }) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            socket?.destroy();
            if (error) reject(error);
            else resolve(reply!);
        };
        timer = setTimeout(() => finish(new Error('WebSocket round trip timed out')), timeoutMs);

        const open = target.tls
            ? tls.connect({ host: target.host, port: target.port, servername: target.host })
            : net.connect({ host: target.host, port: target.port });
        socket = open as unknown as net.Socket;

        open.on('error', (error) => finish(error as Error));
        open.on('connect', () => {
            if (!target.tls) handshake();
        });
        const tlsSocket = open as unknown as tls.TLSSocket;
        tlsSocket.on('secureConnect', () => handshake());

        let handshakeDone = false;
        let buffer = Buffer.alloc(0);
        let wsKey = '';
        function handshake() {
            if (handshakeDone || wsKey) return;
            wsKey = crypto.randomBytes(16).toString('base64');
            const headerLines = [
                `GET ${target.path} HTTP/1.1`,
                `Host: ${target.host}`,
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Key: ${wsKey}`,
                'Sec-WebSocket-Version: 13',
            ];
            for (const [name, value] of Object.entries(extraHeaders)) {
                if (value) headerLines.push(`${name}: ${value}`);
            }
            headerLines.push('\r\n');
            open.write(headerLines.join('\r\n'));
        }

        open.on('data', (chunk: Buffer) => {
            buffer = Buffer.concat([buffer, chunk]);
            if (!handshakeDone) {
                const end = buffer.indexOf('\r\n\r\n');
                if (end < 0) return;
                const head = buffer.subarray(0, end).toString('utf8');
                if (!/^HTTP\/1\.1 101\b/m.test(head)) {
                    finish(new Error(`WebSocket handshake rejected: ${head.split('\r\n')[0]}`));
                    return;
                }
                const expectedAccept = crypto
                    .createHash('sha1')
                    .update(`${wsKey}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
                    .digest('base64');
                if (!head.toLowerCase().includes(expectedAccept.toLowerCase())) {
                    finish(new Error('WebSocket handshake Accept verification failed'));
                    return;
                }
                handshakeDone = true;
                buffer = buffer.subarray(end + 4);
                const frame = encodeClientFrame(opcode, payload);
                if (expectOpcode < 0) {
                    open.write(frame, (writeErr) => {
                        if (writeErr) {
                            finish(writeErr);
                            return;
                        }
                        // 等待底层刷新后断开，避免客户端抢先 RST 丢帧。
                        setTimeout(() => finish(null, { opcode: 0, payload: Buffer.alloc(0) }), 80);
                    });
                    return;
                }
                open.write(frame);
            }
            if (expectOpcode < 0) return;
            if (buffer.length < 2) return;
            const opcode0 = buffer[0] & 0x0F;
            if (opcode0 === 0x8) {
                finish(new Error('WebSocket closed by server before reply'));
                return;
            }
            const len0 = buffer[1] & 0x7F;
            let offset = 2;
            let length = len0;
            if (len0 === 126) {
                if (buffer.length < 4) return;
                length = buffer.readUInt16BE(2);
                offset = 4;
            } else if (len0 === 127) {
                if (buffer.length < 10) return;
                const high = buffer.readUInt32BE(2);
                const low = buffer.readUInt32BE(6);
                if (high > 0) {
                    finish(new Error('WebSocket frame too large'));
                    return;
                }
                length = low;
                offset = 10;
            }
            if (buffer.length < offset + length) return;
            const replyPayload = buffer.subarray(offset, offset + length);
            if (opcode0 !== expectOpcode) {
                finish(new Error(`unexpected WebSocket reply opcode: ${opcode0}`));
                return;
            }
            finish(null, { opcode: opcode0, payload: Buffer.from(replyPayload) });
        });
    });
}

export interface WsKeepAlive {
    isOpen: () => boolean;
    close: () => void;
}

/**
 * 打开持久 WebSocket 连接，握手校验后立即发送 PING（opcode 0x09）并等待首个 PONG（opcode 0x0a），
 * 随后保持连接在线并按间隔发送 PING 保活，直到调用方主动 close() 或超过最大生存期。
 *
 * 2026-12-15 实证：应用宝（/pcyyb/subscribe）与手游助手（/syzs/subscribe）必须在 oauth_callback
 * 执行期间保持以同一 guid 注册的 subscribe PING 连接在线，断链 50~150ms 内网关即返回 HTTP 403 / -107。
 */
export function openWsPingKeepAlive(
    rawUrl: string,
    payload: string,
    timeoutMs: number,
    extraHeaders: Record<string, string> = {},
    options: { keepAliveIntervalMs?: number; maxLifetimeMs?: number; pongTimeoutMs?: number } = {},
): Promise<WsKeepAlive> {
    const target = parseWsUrl(rawUrl);
    const payloadBuf = Buffer.from(payload, 'utf8');
    // 本项目订阅用于短期扫码会话，保留已验证的 15 秒间隔；不照搬上游长会话的 300 秒。
    const keepAliveIntervalMs = options.keepAliveIntervalMs ?? 15_000;
    const pongTimeoutMs = options.pongTimeoutMs ?? 15_000;
    const maxLifetimeMs = options.maxLifetimeMs ?? 180_000;

    return new Promise((resolve, reject) => {
        let settled = false;
        let openState = false;
        let closedByClient = false;
        let handshakeDone = false;
        let wsKey = '';
        let buffer = Buffer.alloc(0);
        let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
        let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
        let pongTimer: ReturnType<typeof setTimeout> | undefined;
        let lifetimeTimer: ReturnType<typeof setTimeout> | undefined;

        const open = target.tls
            ? tls.connect({ host: target.host, port: target.port, servername: target.host })
            : net.connect({ host: target.host, port: target.port });
        const socket = open as unknown as net.Socket;

        const clearTimers = () => {
            if (handshakeTimer) clearTimeout(handshakeTimer);
            if (heartbeatTimer) clearInterval(heartbeatTimer);
            if (pongTimer) clearTimeout(pongTimer);
            if (lifetimeTimer) clearTimeout(lifetimeTimer);
            handshakeTimer = undefined;
            heartbeatTimer = undefined;
            pongTimer = undefined;
            lifetimeTimer = undefined;
        };

        const close = () => {
            if (closedByClient) return;
            closedByClient = true;
            openState = false;
            clearTimers();
            try {
                if (!socket.destroyed) socket.destroy();
            } catch {
                // ignore destroy errors
            }
        };

        const failBeforeReady = (error: Error) => {
            if (settled) return;
            settled = true;
            close();
            reject(error);
        };

        handshakeTimer = setTimeout(
            () => failBeforeReady(new Error('WebSocket subscribe ping timed out')),
            timeoutMs,
        );

        const handle: WsKeepAlive = {
            isOpen: () => openState && !closedByClient && !socket.destroyed,
            close,
        };

        open.on('error', (error) => {
            openState = false;
            if (!settled) failBeforeReady(error as Error);
            else close();
        });
        open.on('close', () => {
            openState = false;
            if (!settled) failBeforeReady(new Error('WebSocket closed before PONG reply'));
            else clearTimers();
        });
        open.on('connect', () => {
            if (!target.tls) handshake();
        });
        const tlsSocket = open as unknown as tls.TLSSocket;
        tlsSocket.on('secureConnect', () => handshake());

        function handshake() {
            if (handshakeDone || wsKey || closedByClient) return;
            wsKey = crypto.randomBytes(16).toString('base64');
            const headerLines = [
                `GET ${target.path} HTTP/1.1`,
                `Host: ${target.host}`,
                'Upgrade: websocket',
                'Connection: Upgrade',
                `Sec-WebSocket-Key: ${wsKey}`,
                'Sec-WebSocket-Version: 13',
            ];
            for (const [name, value] of Object.entries(extraHeaders)) {
                if (value) headerLines.push(`${name}: ${value}`);
            }
            headerLines.push('\r\n');
            open.write(headerLines.join('\r\n'));
        }

        open.on('data', (chunk: Buffer) => {
            if (closedByClient) return;
            if (settled) {
                buffer = Buffer.concat([buffer, chunk]);
                while (buffer.length >= 2) {
                    const opcode = buffer[0] & 0x0F;
                    const size = buffer[1] & 0x7F;
                    let offset = 2;
                    let length = size;
                    if (size === 126) {
                        if (buffer.length < 4) return;
                        length = buffer.readUInt16BE(2); offset = 4;
                    } else if (size === 127) {
                        if (buffer.length < 10) return;
                        if (buffer.readUInt32BE(2)) { close(); return; }
                        length = buffer.readUInt32BE(6); offset = 10;
                    }
                    if (length > 1024 * 1024 || buffer[1] & 0x80) { close(); return; }
                    if (buffer.length < offset + length) return;
                    const payload = buffer.subarray(offset, offset + length);
                    buffer = buffer.subarray(offset + length);
                    if (opcode === 0x8) { close(); return; }
                    if (opcode === 0x9) open.write(encodeClientFrame(0xA, payload));
                    if (opcode === 0xA && pongTimer) { clearTimeout(pongTimer); pongTimer = undefined; }
                }
                return;
            }
            buffer = Buffer.concat([buffer, chunk]);
            if (!handshakeDone) {
                const end = buffer.indexOf('\r\n\r\n');
                if (end < 0) return;
                const head = buffer.subarray(0, end).toString('utf8');
                if (!/^HTTP\/1\.1 101\b/m.test(head)) {
                    failBeforeReady(new Error(`WebSocket handshake rejected: ${head.split('\r\n')[0]}`));
                    return;
                }
                const expectedAccept = crypto
                    .createHash('sha1')
                    .update(`${wsKey}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
                    .digest('base64');
                if (!head.toLowerCase().includes(expectedAccept.toLowerCase())) {
                    failBeforeReady(new Error('WebSocket handshake Accept verification failed'));
                    return;
                }
                handshakeDone = true;
                buffer = buffer.subarray(end + 4);
                open.write(encodeClientFrame(0x9, payloadBuf));
            }
            if (buffer.length < 2) return;
            const opcode0 = buffer[0] & 0x0F;
            if (opcode0 === 0x8) {
                failBeforeReady(new Error('WebSocket closed by server before PONG reply'));
                return;
            }
            const len0 = buffer[1] & 0x7F;
            let offset = 2;
            let length = len0;
            if (len0 === 126) {
                if (buffer.length < 4) return;
                length = buffer.readUInt16BE(2);
                offset = 4;
            } else if (len0 === 127) {
                if (buffer.length < 10) return;
                if (buffer.readUInt32BE(2) > 0) {
                    failBeforeReady(new Error('WebSocket frame too large'));
                    return;
                }
                length = buffer.readUInt32BE(6);
                offset = 10;
            }
            if (buffer.length < offset + length) return;
            if (opcode0 !== 0xA) {
                failBeforeReady(new Error(`unexpected WebSocket reply opcode: ${opcode0}`));
                return;
            }
            settled = true;
            openState = true;
            buffer = Buffer.alloc(0);
            if (handshakeTimer) {
                clearTimeout(handshakeTimer);
                handshakeTimer = undefined;
            }
            if (keepAliveIntervalMs > 0) {
                heartbeatTimer = setInterval(() => {
                    if (!handle.isOpen()) {
                        close();
                        return;
                    }
                    try {
                        if (pongTimer) return;
                        open.write(encodeClientFrame(0x9, payloadBuf));
                        pongTimer = setTimeout(() => close(), pongTimeoutMs);
                        pongTimer.unref?.();
                    } catch {
                        close();
                    }
                }, keepAliveIntervalMs);
                heartbeatTimer.unref?.();
            }
            if (maxLifetimeMs > 0) {
                lifetimeTimer = setTimeout(() => close(), maxLifetimeMs);
                lifetimeTimer.unref?.();
            }
            resolve(handle);
        });
    });
}

/** 发 PING（opcode 0x09）并等待 PONG（opcode 0x0a）。 */
export function wsPing(url: string, payload: string, timeoutMs: number, extraHeaders: Record<string, string> = {}): Promise<Buffer> {
    return wsRoundTrip(url, 0x9, Buffer.from(payload, 'utf8'), 0xA, timeoutMs, extraHeaders).then((reply) => reply.payload);
}

/** 握手校验后发一帧 TEXT（opcode 0x01）。 */
export function wsSendText(url: string, payload: string, timeoutMs: number, extraHeaders: Record<string, string> = {}): Promise<void> {
    return wsRoundTrip(url, 0x1, Buffer.from(payload, 'utf8'), -1, timeoutMs, extraHeaders).then(() => undefined);
}
